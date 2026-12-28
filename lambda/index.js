// @ts-check
"use strict";

// TODO: maybe add dynamic entities, see: https://developer.amazon.com/en-US/docs/alexa/custom-skills/use-dynamic-entities-for-customized-interactions.html
// https://github.com/alexa-samples/dynamic-entities-demo
// This would improve how well Alexa recognizes course names and the text of the possible answers.

const Alexa = require("ask-sdk-core");
const i18next = require("i18next").createInstance();
const config = require("./config.js");
const util = require("./util.js");
const answerParser = require("./answerParser.js");
const trainingHandler = require("./trainingHandler.js");
const dbHandler = require("./dbHandler.js");
const uiHandler = require("./uiHandler.js");
const PersistenceAdapter = require("./persistenceAdapter.js");
const { startTimeLimit } = require("./dbClient.js");

const languageStrings = {
    "en": require("./i18n/en"),
    "de": require("./i18n/de"),
};
const FALLBACK_LANGUAGE = "en";

i18next.init({
    lng: FALLBACK_LANGUAGE,
    fallbackLng: FALLBACK_LANGUAGE,
    resources: languageStrings,
    interpolation: { escapeValue: false }
});

// End the session if this many requests in a row failed, instead of asking the user to try again forever
const MAX_ERRORS = 2;

// Intents that can contain an answer or the choice of a course. Which one of them Alexa selects
// for short phrases is not reliable, so they are all treated the same.
const ANSWER_INTENTS = ["AMAZON.YesIntent", "AMAZON.NoIntent", "TrueFalseAnswerIntent", "NumericAnswerIntent",
    "AnswerTextIntent", "ChooseCourseIntent"];

// -------------------------------------------------------------------
// Utility functions

function getLanguage(handlerInput) {
    const language = (handlerInput.requestEnvelope.request.locale || "").substring(0, 2);
    return Object.prototype.hasOwnProperty.call(languageStrings, language) ? language : FALLBACK_LANGUAGE;
}

function getSession(handlerInput) {
    return handlerInput.requestEnvelope.session ? handlerInput.attributesManager.getSessionAttributes() : {};
}

function isIntent(handlerInput, ...intentNames) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === "IntentRequest"
        && intentNames.includes(Alexa.getIntentName(handlerInput.requestEnvelope));
}

function isInState(handlerInput, state) {
    return getSession(handlerInput).state === state;
}

/**
 * Create a function for a request handler, which loads and saves the attributes and builds the response.
 * @param {function(Object): Promise<Object>} getResponse - Receives the context, returns
 * { speakOutput, repromptOutput, notUnderstood, endSession }. For everything except speakOutput, the default is fine.
 */
function createHandle(getResponse) {
    return async handlerInput => {
        const session = getSession(handlerInput);
        const persistent = await handlerInput.attributesManager.getPersistentAttributes();
        trainingHandler.initializeUser(persistent);
        const context = {
            handlerInput,
            session,
            persistent,
            userId: Alexa.getUserId(handlerInput.requestEnvelope),
            language: getLanguage(handlerInput)
        };

        const response = await getResponse(context);

        const repromptOutput = response.repromptOutput || response.speakOutput;
        session.repromptOutput = repromptOutput;
        session.errorCount = 0;
        if (response.notUnderstood) {
            session.notUnderstoodCount = (session.notUnderstoodCount || 0) + 1;
            // If asked to repeat, only repeat the question and not that something was not understood
            session.speakOutput = repromptOutput;
        } else {
            session.notUnderstoodCount = 0;
            session.speakOutput = response.speakOutput;
        }
        if (!response.dataDeleted) {
            trainingHandler.rememberTraining(context);
            await savePersistentAttributes(handlerInput, persistent);
        }

        handlerInput.responseBuilder.speak(util.toSpeech(response.speakOutput));
        if (response.endSession) {
            return handlerInput.responseBuilder.withShouldEndSession(true).getResponse();
        }
        return handlerInput.responseBuilder.reprompt(util.toSpeech(repromptOutput)).getResponse();
    };
}

async function savePersistentAttributes(handlerInput, persistent) {
    try {
        handlerInput.attributesManager.setPersistentAttributes(persistent);
        await handlerInput.attributesManager.savePersistentAttributes();
    } catch (error) {
        // The session attributes are sufficient to continue the conversation
        console.error(`Unable to save persistent attributes: ${error.message}`);
    }
}

// -------------------------------------------------------------------
// Launch

const LaunchRequestHandler = {
    canHandle(handlerInput) {
        return Alexa.getRequestType(handlerInput.requestEnvelope) === "LaunchRequest";
    },
    handle: createHandle(async context => {
        const { handlerInput, session, persistent, language } = context;
        const t = handlerInput.t;
        let welcomeBack = false;
        let availableTrainings = null;
        let response;

        if (config.useStudentName && !persistent.studentName) {
            session.state = config.states.STUDENT_NAME;
            response = { speakOutput: t("WELCOME"), repromptOutput: t("WELCOME_REPROMPT") };
        } else if (config.useStudentName || persistent.currentTrainingName) {
            // User has already started a training - ask to resume
            welcomeBack = true;
            session.state = config.states.CHOOSE_COURSE;
            session.prompt = config.prompts.RESUME;
            const prompt = config.useStudentName ?
                t("WELCOME_PERSONALIZED_REPROMPT") :
                t("WELCOME_PERSONALIZED_REPROMPT_NONAME", { currentTrainingName: persistent.currentTrainingName });
            const speakOutput = config.useStudentName ?
                t("WELCOME_PERSONALIZED", { studentName: persistent.studentName, prompt }) :
                t("WELCOME_PERSONALIZED_NONAME", { prompt });
            response = { speakOutput, repromptOutput: prompt };
        } else {
            // User has not started a course yet - treat as a new user!
            const trainings = await dbHandler.getTrainingNamesForSpeech(language, t("AVAILABLE_COURSES_OR"));
            if (trainings.numTrainings === 0) {
                return { speakOutput: t("NO_COURSES_AVAILABLE"), endSession: true };
            }
            availableTrainings = trainings.availableTrainings;
            const isSingle = trainings.numTrainings === 1;
            session.state = config.states.CHOOSE_COURSE;
            session.prompt = isSingle ? config.prompts.START_SINGLE : config.prompts.CHOOSE;
            response = {
                speakOutput: t(isSingle ? "WELCOME_ONECOURSE_NONAME" : "WELCOME_NONAME", { availableTrainings }),
                repromptOutput: t(isSingle ? "WELCOME_ONECOURSE_REPROMPT_NONAME" : "WELCOME_REPROMPT_NONAME", { availableTrainings })
            };
        }

        uiHandler.showWelcomeUi(welcomeBack, availableTrainings, persistent.finishedTrainings, persistent.totalQuestionsAsked, handlerInput);
        return response;
    })
};

// -------------------------------------------------------------------
// Training

const TrainingAnswerHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, ...ANSWER_INTENTS) && isInState(handlerInput, config.states.TRAINING);
    },
    handle: createHandle(context =>
        trainingHandler.handleAnswer(context.handlerInput.requestEnvelope.request.intent, context))
};

const SkipQuestionIntentHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, "SkipQuestionIntent") && isInState(handlerInput, config.states.TRAINING);
    },
    handle: createHandle(trainingHandler.skipQuestion)
};

// -------------------------------------------------------------------
// Choose and resume courses

// Answers outside of a training: yes / no, or the choice of a course
const ChoiceHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, ...ANSWER_INTENTS)
            && !isInState(handlerInput, config.states.TRAINING)
            && !isInState(handlerInput, config.states.STUDENT_NAME);
    },
    handle: createHandle(async context => {
        const { handlerInput, session, language } = context;
        const intent = handlerInput.requestEnvelope.request.intent;
        const isYes = answerParser.parseYesNo(intent, language, session.prompt === config.prompts.CONFIRM_DELETE);
        if (isYes !== null) {
            return await handleYesNo(isYes, context);
        }
        if (session.prompt === config.prompts.CONFIRM_DELETE) {
            return await trainingHandler.handleNotUnderstood(context);
        }
        if (session.prompt === config.prompts.RESUME) {
            // "The last one" or "another one"
            const isResume = answerParser.parseResume(intent, language);
            if (isResume !== null) {
                return await handleYesNo(isResume, context);
            }
        }
        return await trainingHandler.chooseCourse(intent, context);
    })
};

async function handleYesNo(isYes, context) {
    const { handlerInput, session, persistent, language } = context;
    const t = handlerInput.t;
    switch (session.prompt) {
    case config.prompts.CONFIRM_DELETE:
        return isYes ? await deleteData(context) : await trainingHandler.askForCourse(context, t("DELETE_DATA_CANCELLED"));
    case config.prompts.TRAIN_AGAIN:
        return isYes ?
            await trainingHandler.restartTraining(context) :
            { speakOutput: t("TRAINING_FINISHED_NO_RESTART"), endSession: true };
    case config.prompts.RESUME:
        // "No" means that the user would like to start another course
        return isYes && persistent.currentTrainingName ?
            await trainingHandler.resumeTraining(context) :
            await trainingHandler.askForCourse(context);
    default:
        if (isYes) {
            const trainings = await dbHandler.getTrainingList(language);
            // With multiple courses, "yes" does not tell which one to start
            return trainings.length === 1 ?
                await trainingHandler.startTraining(trainings[0], "SELECTED_COURSE_START_TRAINING", context) :
                await trainingHandler.askForCourse(context);
        }
        return { speakOutput: t("DOES_NOT_WANT_TO_TRAIN"), endSession: true };
    }
}

const ListCoursesIntentHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, "ListCoursesIntent") && !isInState(handlerInput, config.states.TRAINING);
    },
    handle: createHandle(context => trainingHandler.askForCourse(context, null, "AVAILABLE_COURSES_LIST"))
};

const ResumeCourseIntentHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, "ResumeCourseIntent") && !isInState(handlerInput, config.states.TRAINING);
    },
    handle: createHandle(async context => {
        const { handlerInput, session, persistent } = context;
        if (!persistent.currentTrainingName) {
            // No course started yet - can not resume
            return await trainingHandler.askForCourse(context, handlerInput.t("ERROR_RESUME_NO_COURSE_STARTED"));
        }
        // If the training is finished, the user wants to train again
        return session.state === config.states.FINISHED ?
            await trainingHandler.restartTraining(context) :
            await trainingHandler.resumeTraining(context);
    })
};

// -------------------------------------------------------------------
// Touch events from the screen (APL)

const AplUserEventHandler = {
    canHandle(handlerInput) {
        return Alexa.getRequestType(handlerInput.requestEnvelope) === "Alexa.Presentation.APL.UserEvent";
    },
    handle: createHandle(async context => {
        const { handlerInput, session, persistent, language } = context;
        const { token, arguments: [action, value] = [] } = handlerInput.requestEnvelope.request;
        const number = Number(value);

        // Screens still show the question after the session timed out
        if (!session.state && persistent.activeTraining
            && token === uiHandler.getQuestionToken(persistent.activeTraining.questionId)) {
            trainingHandler.restoreTraining(context);
        }

        if (action === "ListItemSelected" && session.state === config.states.TRAINING
            && token === uiHandler.getQuestionToken(session.questionId)) {
            return await trainingHandler.handleSelectedAnswer(number, context);
        }
        if (action === "ListItemSelected" && token === config.aplTokens.CHOOSE_COURSE
            && session.state !== config.states.TRAINING) {
            const training = (await dbHandler.getTrainingList(language))[number - 1];
            if (training) {
                return await trainingHandler.startTraining(training, "SELECTED_COURSE_START_TRAINING", context);
            }
        }
        if (action === "trainAgain" && (session.state === config.states.FINISHED || !session.state)
            && (persistent.currentTrainingName || number !== 1)) {
            session.prompt = config.prompts.TRAIN_AGAIN;
            return await handleYesNo(number === 1, context);
        }
        // Tapped on a screen that is outdated, for example twice on the same answer
        return session.state ? repeatPrompt(context) : await trainingHandler.askForCourse(context);
    })
};

// Ask the last question again
function repeatPrompt({ handlerInput, session }) {
    const prompt = session.state === config.states.TRAINING ? session.questionTextWithAnswers : session.repromptOutput;
    return { speakOutput: prompt || handlerInput.t("GENERIC_REPROMPT") };
}

// -------------------------------------------------------------------
// User data

const DeleteDataIntentHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, "DeleteDataIntent") && !isInState(handlerInput, config.states.TRAINING);
    },
    handle: createHandle(async ({ handlerInput, session }) => {
        // Can't be undone, so make sure that Alexa didn't misunderstand the user
        session.state = config.states.CHOOSE_COURSE;
        session.prompt = config.prompts.CONFIRM_DELETE;
        return { speakOutput: handlerInput.t("DELETE_DATA_CONFIRM") };
    })
};

async function deleteData({ handlerInput, userId }) {
    await dbHandler.deleteAnswersForUser(userId);
    await handlerInput.attributesManager.deletePersistentAttributes();
    return { speakOutput: handlerInput.t("DELETE_DATA_CONFIRMED"), endSession: true, dataDeleted: true };
}

// -------------------------------------------------------------------
// Generic input handlers

const HelpIntentHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, "AMAZON.HelpIntent");
    },
    handle: createHandle(async context => {
        const { handlerInput, session } = context;
        const t = handlerInput.t;
        const helpOutput = t("HELP_PROMPT") + " ";
        if (session.state === config.states.TRAINING) {
            // The help text is long, so repeat what the question was
            return {
                speakOutput: `${helpOutput}${t("HELP_STATE_TRAINING")} ${session.questionTextWithAnswers}`,
                repromptOutput: session.questionTextWithAnswers
            };
        }
        if (session.state === config.states.FINISHED) {
            session.prompt = config.prompts.TRAIN_AGAIN;
            return { speakOutput: helpOutput + t("HELP_STATE_FINISHED"), repromptOutput: t("TRAINING_RESTART_PROMPT") };
        }
        return await trainingHandler.askForCourse(context, helpOutput + t("HELP_STATE_CHOOSE_COURSE"));
    })
};

const RepeatIntentHandler = {
    canHandle(handlerInput) {
        // Continuing isn't possible within a training: the user most likely waits for the question
        return isIntent(handlerInput, "AMAZON.RepeatIntent")
            || (isIntent(handlerInput, "ResumeCourseIntent") && isInState(handlerInput, config.states.TRAINING));
    },
    handle: createHandle(async context => {
        const { session } = context;
        if (session.state === config.states.TRAINING) {
            return repeatPrompt(context);
        }
        return session.speakOutput ?
            { speakOutput: session.speakOutput, repromptOutput: session.repromptOutput } :
            await trainingHandler.askForCourse(context);
    })
};

const CancelAndStopIntentHandler = {
    canHandle(handlerInput) {
        return isIntent(handlerInput, "AMAZON.CancelIntent", "AMAZON.StopIntent", "AMAZON.NavigateHomeIntent");
    },
    handle(handlerInput) {
        // An active training is already saved, so the user can continue it later
        return handlerInput.responseBuilder
            .speak(util.toSpeech(handlerInput.t("EXIT")))
            .withShouldEndSession(true)
            .getResponse();
    }
};

const SessionEndedRequestHandler = {
    canHandle(handlerInput) {
        return Alexa.getRequestType(handlerInput.requestEnvelope) === "SessionEndedRequest";
    },
    handle(handlerInput) {
        // The skill can't respond anymore, but the reason shows why users leave the conversation
        const { reason, error } = handlerInput.requestEnvelope.request;
        const { state, questionType } = getSession(handlerInput);
        console.log("Session ended: " + JSON.stringify({ reason, error, state, questionType }));
        return handlerInput.responseBuilder.getResponse();
    }
};

// The fallback intent, as well as all intents that are not expected in the current state.
// Has to be the last handler.
const NotUnderstoodHandler = {
    canHandle(handlerInput) {
        return Alexa.getRequestType(handlerInput.requestEnvelope) === "IntentRequest";
    },
    handle: createHandle(async context => {
        const { handlerInput, session } = context;
        console.log(`Not understood: ${Alexa.getIntentName(handlerInput.requestEnvelope)}. State: ${session.state}.`);
        return await trainingHandler.handleNotUnderstood(context);
    })
};

// -------------------------------------------------------------------
// Error handling

const ErrorHandler = {
    canHandle() {
        return true;
    },
    handle(handlerInput, error) {
        console.error(`Error handled: ${error.message}`, error.stack);
        const { request, session } = handlerInput.requestEnvelope;
        if (!session || !(request.type === "LaunchRequest" || request.type === "IntentRequest"
            || request.type === "Alexa.Presentation.APL.UserEvent")) {
            // The skill can't talk to the user in this case
            return handlerInput.responseBuilder.getResponse();
        }

        // Go back to the state before this request, so that the user can simply try again
        const previousSession = { ...session.attributes };
        previousSession.errorCount = (previousSession.errorCount || 0) + 1;
        handlerInput.attributesManager.setSessionAttributes(previousSession);

        const t = handlerInput.t;
        if (previousSession.errorCount >= MAX_ERRORS) {
            return handlerInput.responseBuilder
                .speak(util.toSpeech(t("ERROR_REPEATED")))
                .withShouldEndSession(true)
                .getResponse();
        }
        const prompt = previousSession.repromptOutput || t("GENERIC_REPROMPT");
        return handlerInput.responseBuilder
            .speak(util.toSpeech(t("ERROR") + " " + prompt))
            .reprompt(util.toSpeech(prompt))
            .getResponse();
    }
};

const TimeLimitInterceptor = {
    process() {
        startTimeLimit();
    }
};

const LocalizationInterceptor = {
    process(handlerInput) {
        handlerInput.t = i18next.getFixedT(getLanguage(handlerInput));
    }
};

// -------------------------------------------------------------------
// Skill setup

const skillBuilder = Alexa.SkillBuilders.custom()
    .addRequestHandlers(
        LaunchRequestHandler,
        // Training
        TrainingAnswerHandler,
        SkipQuestionIntentHandler,
        // Course logic
        ChoiceHandler,
        ListCoursesIntentHandler,
        ResumeCourseIntentHandler,
        // Data handling
        DeleteDataIntentHandler,
        // APL
        AplUserEventHandler,
        // Generic Alexa
        HelpIntentHandler,
        RepeatIntentHandler,
        CancelAndStopIntentHandler,
        SessionEndedRequestHandler,
        NotUnderstoodHandler, // make sure this is last so it doesn't override the other intent handlers
    )
    .withPersistenceAdapter(
        new PersistenceAdapter(process.env.DYNAMODB_TABLE_NAME || "Learning-Assistant")
    )
    .addErrorHandlers(ErrorHandler)
    .addRequestInterceptors(TimeLimitInterceptor, LocalizationInterceptor);

const skill = skillBuilder.create();

// Starting with Node.js 24, AWS Lambda only supports async handlers without callback parameter
exports.handler = async (event, context) => skill.invoke(event, context);

// The local debugger of the Alexa Skills Kit still needs a handler with callback
exports.debugHandler = skillBuilder.lambda();
