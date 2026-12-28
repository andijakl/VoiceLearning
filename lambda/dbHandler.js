"use strict";
const {
    GetCommand, UpdateCommand, BatchWriteCommand, paginateQuery, paginateScan
} = require("@aws-sdk/lib-dynamodb");
const { getDocumentClient, getSendOptions } = require("./dbClient.js");

const DB_TABLE_TRAININGS = "LearningAssistantTrainings";
const DB_TABLE_QUESTIONS = "LearningAssistantQuestions";
const DB_TABLE_ANSWERS = "LearningAssistantAnswers";

// Maximum number of items DynamoDB accepts in a single batch write
const BATCH_WRITE_SIZE = 25;
const BATCH_WRITE_ATTEMPTS = 3;

// Errors when reading trainings or questions are passed on to the caller: without that data,
// the conversation can't continue, and the skill's error handler informs the user.

async function collectItems(paginator) {
    const items = [];
    for await (const page of paginator) {
        items.push(...(page.Items || []));
    }
    return items;
}

module.exports.getTrainingList = async function getTrainingList(language) {
    const trainings = await collectItems(paginateScan({ client: getDocumentClient() }, {
        TableName: DB_TABLE_TRAININGS
    }, getSendOptions()));
    // Only keep trainings available in the specified language.
    // Languages is a string set in the DB, which the SDK returns as a Set.
    return trainings.filter(training => [...(training.Languages || [])].includes(language));
};

module.exports.getTrainingNames = async function getTrainingNames(language) {
    const trainings = await module.exports.getTrainingList(language);
    return trainings.map(training => training.TrainingName);
};

module.exports.getTrainingNamesForSpeech = async function getTrainingNamesForSpeech(language, lastSeparator) {
    const trainingNames = await module.exports.getTrainingNames(language);
    return {
        trainingNames,
        numTrainings: trainingNames.length,
        availableTrainings: module.exports.getTrainingNamesForSpeechListAvailable(trainingNames, lastSeparator)
    };
};

module.exports.getTrainingNamesForSpeechListAvailable = function getTrainingNamesForSpeechListAvailable(trainingNames, lastSeparator) {
    if (trainingNames.length <= 1) {
        return trainingNames[0] || "";
    }
    return trainingNames.slice(0, -1).join(", ") + lastSeparator + trainingNames.slice(-1);
};

module.exports.getQuestionIdListForTraining = async function getQuestionIdListForTraining(trainingId) {
    const questions = await collectItems(paginateQuery({ client: getDocumentClient() }, {
        TableName: DB_TABLE_QUESTIONS,
        KeyConditionExpression: "TrainingId = :tid",
        ExpressionAttributeValues: { ":tid": trainingId },
        ProjectionExpression: "QuestionId"
    }, getSendOptions()));
    return questions.map(question => question.QuestionId);
};

// Returns null if the question does not exist (anymore)
module.exports.getQuestion = async function getQuestion(trainingId, questionId, language) {
    const { Item: question } = await getDocumentClient().send(new GetCommand({
        TableName: DB_TABLE_QUESTIONS,
        Key: { TrainingId: trainingId, QuestionId: questionId }
    }), getSendOptions());
    if (!question) {
        return null;
    }
    // Use locale specific versions of the texts if available
    return {
        ...question,
        QuestionText: question["QuestionText-" + language] || question.QuestionText,
        PossibleAnswers: question["PossibleAnswers-" + language] || question.PossibleAnswers
    };
};

module.exports.logAnswerForUser = async function logAnswerForUser(userId, trainingId, questionId, isCorrect) {
    try {
        await getDocumentClient().send(new UpdateCommand({
            TableName: DB_TABLE_ANSWERS,
            Key: { UserTrainingId: `${userId}#${trainingId}`, QuestionId: questionId },
            UpdateExpression: "ADD #counter :increment",
            ExpressionAttributeNames: { "#counter": isCorrect ? "CorrectCount" : "WrongCount" },
            ExpressionAttributeValues: { ":increment": 1 }
        }), getSendOptions(true));
    } catch (err) {
        // Only influences the order of future questions - no reason to interrupt the training
        console.error("Error updating answer count in db: " + err.message);
    }
};

module.exports.getAnswersForUser = async function getAnswersForUser(userId, trainingId) {
    try {
        return await collectItems(paginateQuery({ client: getDocumentClient() }, {
            TableName: DB_TABLE_ANSWERS,
            KeyConditionExpression: "UserTrainingId = :utid",
            ExpressionAttributeValues: { ":utid": `${userId}#${trainingId}` },
            ProjectionExpression: "QuestionId, CorrectCount, WrongCount"
        }, getSendOptions(true)));
    } catch (err) {
        // Only influences the order of the questions - no reason to interrupt the training
        console.error("Error getting answers list from db: " + err.message);
        return [];
    }
};

// Delete the answer history of the user for all trainings, including those that are no longer offered
module.exports.deleteAnswersForUser = async function deleteAnswersForUser(userId) {
    const client = getDocumentClient();
    const answers = await collectItems(paginateScan({ client }, {
        TableName: DB_TABLE_ANSWERS,
        FilterExpression: "begins_with(UserTrainingId, :prefix)",
        ExpressionAttributeValues: { ":prefix": `${userId}#` },
        ProjectionExpression: "UserTrainingId, QuestionId",
        ConsistentRead: true
    }, getSendOptions()));
    for (let i = 0; i < answers.length; i += BATCH_WRITE_SIZE) {
        let requests = answers.slice(i, i + BATCH_WRITE_SIZE).map(({ UserTrainingId, QuestionId }) => (
            { DeleteRequest: { Key: { UserTrainingId, QuestionId } } }
        ));
        for (let attempt = 0; requests.length > 0; attempt++) {
            if (attempt === BATCH_WRITE_ATTEMPTS) {
                throw new Error("Unable to delete all answers of the user");
            }
            const { UnprocessedItems } = await client.send(new BatchWriteCommand({
                RequestItems: { [DB_TABLE_ANSWERS]: requests }
            }), getSendOptions());
            requests = (UnprocessedItems && UnprocessedItems[DB_TABLE_ANSWERS]) || [];
        }
    }
};
