"use strict";
// Runs conversations against the real skill code. Only the connection to DynamoDB is replaced.
const { marshall, unmarshall } = require("@aws-sdk/util-dynamodb");
const { getDocumentClient } = require("../dbClient.js");
const { handler } = require("../index.js");

const USER_ID = "test-user";
const models = {
    "en-US": require("../../skill-package/interactionModels/custom/en-US.json"),
    "de-DE": require("../../skill-package/interactionModels/custom/de-DE.json")
};

// Same conversion as for the real DB, which for example rejects NaN
const convert = item => unmarshall(marshall(item, { removeUndefinedValues: true }));

class SkillSimulator {
    constructor({ locale = "en-US", trainings, questions, user, hasScreen = true } = {}) {
        this.locale = locale;
        this.hasScreen = hasScreen;
        this.trainings = trainings || [
            { TrainingId: 2, TrainingName: "3D Visualization", Languages: new Set(["en", "de"]) },
            { TrainingId: 1, TrainingName: "Web Technologies", Languages: new Set(["en", "de"]) }
        ];
        this.questions = questions || [
            { TrainingId: 1, QuestionId: 1, QuestionType: 1, CorrectAnswer: 1, QuestionText: "HTML is a markup language.", "QuestionText-de": "HTML ist eine Auszeichnungssprache." },
            { TrainingId: 1, QuestionId: 2, QuestionType: 2, CorrectAnswer: 2, QuestionText: "What defines styles?", PossibleAnswers: "HTML|Cascading Style Sheets|SQL" },
            { TrainingId: 1, QuestionId: 3, QuestionType: 1, CorrectAnswer: 0, QuestionText: "SQL is a browser." },
            { TrainingId: 2, QuestionId: 1, QuestionType: 1, CorrectAnswer: 1, QuestionText: "A cube has six sides." }
        ];
        this.user = user;
        this.answers = [];
        this.failing = new Set(); // names of commands that currently fail
        this.newSession();
        getDocumentClient().send = async command => this.runCommand(command.constructor.name, command.input);
    }

    newSession() {
        this.attributes = {};
        this.isNew = true;
    }

    runCommand(name, input) {
        if (this.failing.has(name) || this.failing.has(`${name}:${input.TableName}`)) {
            throw new Error("Database not available");
        }
        const values = input.ExpressionAttributeValues || {};
        switch (`${name}:${input.TableName}`) {
        case "GetCommand:Learning-Assistant":
            return this.user ? { Item: convert({ id: USER_ID, attributes: this.user }) } : {};
        case "PutCommand:Learning-Assistant":
            this.user = convert(input.Item).attributes;
            return {};
        case "DeleteCommand:Learning-Assistant":
            this.user = undefined;
            return {};
        case "ScanCommand:LearningAssistantTrainings":
            return { Items: this.trainings.map(convert) };
        case "QueryCommand:LearningAssistantQuestions":
            return { Items: this.questions.filter(q => q.TrainingId === values[":tid"]).map(convert) };
        case "GetCommand:LearningAssistantQuestions":
            return { Item: this.questions.map(convert).find(q => q.TrainingId === input.Key.TrainingId && q.QuestionId === input.Key.QuestionId) };
        case "QueryCommand:LearningAssistantAnswers":
            return { Items: this.answers.filter(a => a.UserTrainingId === values[":utid"]) };
        case "ScanCommand:LearningAssistantAnswers":
            return { Items: this.answers.filter(a => a.UserTrainingId.startsWith(values[":prefix"])) };
        case "UpdateCommand:LearningAssistantAnswers":
            this.answers.push({ ...input.Key, [input.ExpressionAttributeNames["#counter"]]: 1 });
            return {};
        }
        if (name === "BatchWriteCommand") {
            const keys = input.RequestItems.LearningAssistantAnswers.map(r => JSON.stringify(r.DeleteRequest.Key));
            this.answers = this.answers.filter(({ UserTrainingId, QuestionId }) => !keys.includes(JSON.stringify({ UserTrainingId, QuestionId })));
            return {};
        }
        throw new Error(`Not supported by the simulator: ${name} for ${input.TableName}`);
    }

    async send(request) {
        const response = await handler({
            version: "1.0",
            session: { new: this.isNew, sessionId: "session", application: {}, user: { userId: USER_ID }, attributes: this.attributes },
            context: { System: { application: {}, user: { userId: USER_ID }, device: { deviceId: "device", supportedInterfaces: this.hasScreen ? { "Alexa.Presentation.APL": {} } : {} } } },
            request: { requestId: "request", timestamp: new Date().toISOString(), locale: this.locale, ...request }
        }, {});
        this.isNew = false;
        // Same as in Alexa: attributes are transferred as JSON
        this.attributes = JSON.parse(JSON.stringify(response.sessionAttributes || {}));
        const getText = output => output && output.outputSpeech ? output.outputSpeech.ssml.replace(/^<speak>|<\/speak>$/g, "") : null;
        const directive = (response.response.directives || [])[0];
        if (directive) {
            this.token = directive.token;
        }
        return {
            speech: getText(response.response),
            reprompt: getText(response.response.reprompt),
            isEnded: response.response.shouldEndSession === true,
            directive
        };
    }

    launch() {
        return this.send({ type: "LaunchRequest" });
    }

    // Like Alexa, resolves the spoken text according to the interaction model of the skill
    intent(name, spoken) {
        const { intents, types } = models[this.locale].interactionModel.languageModel;
        const definition = intents.find(intent => intent.name === name);
        if (!definition) {
            throw new Error(`Intent ${name} is missing in the interaction model`);
        }
        const slots = {};
        for (const { name: slotName, type } of definition.slots || []) {
            slots[slotName] = { name: slotName, confirmationStatus: "NONE", value: spoken };
            const customType = types.find(t => t.name === type);
            if (customType && spoken !== undefined) {
                const match = customType.values.find(({ name: { value, synonyms = [] } }) =>
                    [value, ...synonyms].some(text => text.toLowerCase() === spoken.toLowerCase()));
                slots[slotName].resolutions = { resolutionsPerAuthority: [{
                    authority: type,
                    status: { code: match ? "ER_SUCCESS_MATCH" : "ER_SUCCESS_NO_MATCH" },
                    ...(match ? { values: [{ value: { name: match.name.value, id: match.id || "d41d8cd98f00b204" } }] } : {})
                }] };
            }
        }
        return this.send({ type: "IntentRequest", intent: { name, confirmationStatus: "NONE", slots } });
    }

    tap(...args) {
        return this.send({ type: "Alexa.Presentation.APL.UserEvent", token: this.token, arguments: args });
    }
}

module.exports = SkillSimulator;
