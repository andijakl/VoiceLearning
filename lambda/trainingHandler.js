"use strict";
const config = require("./config.js");
const util = require("./util.js");
const dbHandler = require("./dbHandler.js");
const uiHandler = require("./uiHandler.js");
const answerParser = require("./answerParser.js");

// All functions of this module that need information about the current turn receive a context object:
// { handlerInput, session, persistent, userId, language }
// They return the response for the user: { speakOutput, repromptOutput, notUnderstood, endSession }

// Priority score for questions that have never been asked
const UNANSWERED_QUESTION_PRIORITY = -10;

// Session attributes needed to continue an interrupted training
const TRAINING_ATTRIBUTES = ["questionNumber", "score", "questionsAskedThisSession", "questionList", "questionId",
    "questionType", "correctAnswer", "questionText", "questionTextWithAnswers", "possibleAnswersString"];

// -------------------------------------------------------------------
// User data

// Make sure all persistent attributes exist, no matter how the user entered the skill
module.exports.initializeUser = function initializeUser(persistent) {
    const defaults = {
        currentTrainingId: 0,
        currentTrainingName: "",
        startedTrainings: 0,
        finishedTrainings: 0,
        totalQuestionsAsked: 0,
        totalCorrectAnswers: 0,
        totalWrongAnswers: 0
    };
    for (const [name, value] of Object.entries(defaults)) {
        if (typeof persistent[name] !== typeof value || Number.isNaN(persistent[name])) {
            persistent[name] = value;
        }
    }
};

// Remember the state of the training in the persistent attributes: Alexa only waits a few seconds for an
// answer. If the user takes longer to think, the session is over and its attributes are lost.
module.exports.rememberTraining = function rememberTraining({ session, persistent, language }) {
    if (session.state === config.states.TRAINING) {
        persistent.activeTraining = { trainingId: persistent.currentTrainingId, language };
        TRAINING_ATTRIBUTES.forEach(name => {
            persistent.activeTraining[name] = session[name];
        });
    } else if (session.state === config.states.FINISHED) {
        delete persistent.activeTraining;
    }
};

// Restore the state of an interrupted training. Returns false if there is none.
module.exports.restoreTraining = function restoreTraining({ session, persistent, language }) {
    const { activeTraining, currentTrainingId } = persistent;
    if (!activeTraining || activeTraining.trainingId !== currentTrainingId || activeTraining.language !== language) {
        return false;
    }
    session.state = config.states.TRAINING;
    TRAINING_ATTRIBUTES.forEach(name => {
        session[name] = activeTraining[name];
    });
    return true;
};

// -------------------------------------------------------------------
// Start trainings

module.exports.startTraining = async function startTraining(training, introKey, context) {
    const { session, persistent } = context;
    const { currentTrainingId, currentTrainingName } = persistent;
    persistent.currentTrainingId = training.TrainingId;
    persistent.currentTrainingName = training.TrainingName;
    const response = await startCurrentTraining(introKey, context);
    if (session.state !== config.states.TRAINING && currentTrainingId !== training.TrainingId) {
        // There are no questions for this training, so the user can still resume the previous one
        persistent.currentTrainingId = currentTrainingId;
        persistent.currentTrainingName = currentTrainingName;
    }
    return response;
};

module.exports.restartTraining = async function restartTraining(context) {
    return await startCurrentTraining("RESTART_COURSE_START_TRAINING", context);
};

// Continue where the user left off, or start a new training for the last course
module.exports.resumeTraining = async function resumeTraining(context) {
    const { handlerInput, persistent } = context;
    if (!module.exports.restoreTraining(context)) {
        return await startCurrentTraining("RESUMING_COURSE_START_TRAINING", context);
    }
    const introOutput = handlerInput.t("RESUMING_COURSE_START_TRAINING", {
        currentTrainingName: persistent.currentTrainingName
    });
    return withIntro(introOutput, presentQuestion(context));
};

async function startCurrentTraining(introKey, context) {
    const { handlerInput, session, persistent } = context;
    session.state = config.states.TRAINING;
    session.questionNumber = 0;
    session.score = 0;
    session.questionsAskedThisSession = [];
    session.questionList = await dbHandler.getQuestionIdListForTraining(persistent.currentTrainingId);

    const response = await getNextQuestion(context);
    if (session.state !== config.states.TRAINING) {
        // There are no questions for this training, so do not offer to resume it
        persistent.currentTrainingId = 0;
        persistent.currentTrainingName = "";
        return response;
    }
    persistent.startedTrainings += 1;
    let introOutput = handlerInput.t(introKey, {
        currentTrainingName: persistent.currentTrainingName
    });
    // Add instructions when starting the first training
    if (persistent.startedTrainings === 1) {
        introOutput += " " + handlerInput.t("INSTRUCTIONS", {
            numQuestions: Math.min(config.numQuestionsPerTraining, session.questionList.length)
        });
    }
    return withIntro(introOutput, response);
}

function withIntro(introOutput, response) {
    return { ...response, speakOutput: introOutput + " " + response.speakOutput };
}

// -------------------------------------------------------------------
// Choose courses

module.exports.askForCourse = async function askForCourse(context, introOutput = null, promptKey = "AVAILABLE_COURSES_REPROMPT") {
    const { handlerInput, session, language } = context;
    const { trainingNames, numTrainings, availableTrainings } = await dbHandler.getTrainingNamesForSpeech(language, handlerInput.t("AVAILABLE_COURSES_OR"));
    session.state = config.states.CHOOSE_COURSE;
    session.prompt = config.prompts.CHOOSE;
    const intro = introOutput ? introOutput + " " : "";
    if (numTrainings === 0) {
        return { speakOutput: intro + handlerInput.t("NO_COURSES_AVAILABLE"), endSession: true };
    }
    uiHandler.showChooseCourseUi(trainingNames, handlerInput);
    return {
        speakOutput: intro + handlerInput.t(promptKey, { availableTrainings }),
        repromptOutput: handlerInput.t("AVAILABLE_COURSES_REPROMPT", { availableTrainings })
    };
};

module.exports.chooseCourse = async function chooseCourse(intent, context) {
    const { handlerInput, session, language } = context;
    if (answerParser.isOtherCourse(intent, language)) {
        return await module.exports.askForCourse(context);
    }
    const isListKnown = session.prompt === config.prompts.CHOOSE;
    const trainings = await dbHandler.getTrainingList(language);
    const { index, spoken } = answerParser.parseCourse(intent, trainings.map(training => training.TrainingName), isListKnown, language);
    if (index !== null) {
        return await module.exports.startTraining(trainings[index], "SELECTED_COURSE_START_TRAINING", context);
    }
    const errorText = spoken ?
        handlerInput.t("ERROR_COURSE_NOT_FOUND", { userTrainingName: spoken }) :
        handlerInput.t("ERROR_COURSE_NOT_UNDERSTOOD");
    return { ...await module.exports.askForCourse(context, errorText), notUnderstood: true };
};

// -------------------------------------------------------------------
// Handle answers

module.exports.handleAnswer = async function handleAnswer(intent, context) {
    const { session, language } = context;
    const { answer, isSkip, spoken } = answerParser.parseAnswer(intent, session.questionType, session.possibleAnswersString.split("|").map(util.toPlainText), language);
    if (isSkip) {
        return await module.exports.skipQuestion(context);
    }
    return await checkAnswer(answer, spoken, context);
};

// Number of the answer that was selected on the screen (1-based)
module.exports.handleSelectedAnswer = async function handleSelectedAnswer(answerNumber, context) {
    const isYesNo = context.session.questionType === config.questionType.YES_NO;
    return await checkAnswer(isYesNo ? answerNumber === 1 : answerNumber, String(answerNumber), context);
};

module.exports.skipQuestion = async function skipQuestion(context) {
    // Treat it like a wrong answer, so that the question is asked again in one of the next trainings
    return await finishQuestion(false, context.handlerInput.t("TRAINING_QUESTION_SKIPPED"), context);
};

async function finishQuestion(isCorrect, introOutput, context) {
    const { session, persistent, userId } = context;
    const questionId = session.questionId;
    if (isCorrect) {
        session.score += 1;
        persistent.totalCorrectAnswers += 1;
    } else {
        persistent.totalWrongAnswers += 1;
    }
    const response = await getNextQuestion(context);
    // Only log the answer if everything else was successful: otherwise, the user answers this question again
    await dbHandler.logAnswerForUser(userId, persistent.currentTrainingId, questionId, isCorrect);
    return withIntro(introOutput, response);
}

async function checkAnswer(answer, spoken, context) {
    const { handlerInput, session } = context;
    const t = handlerInput.t;
    const isYesNo = session.questionType === config.questionType.YES_NO;
    if (answer === null) {
        // Explain which answers are possible and ask again
        const errorText = spoken ? t("ERROR_TRAINING_INVALID_ANSWER", { answerAsText: spoken }) : t("ERROR_ANSWER_NOT_UNDERSTOOD");
        return {
            speakOutput: `${errorText} ${getAnswerHint(context)} ${session.questionTextWithAnswers}`,
            repromptOutput: session.questionTextWithAnswers,
            notUnderstood: true
        };
    }

    // Repeat what the user said
    const answerOutput = isYesNo ?
        t("TRAINING_REPEAT_ANSWER", { answerAsText: t(answer ? "YES" : "NO") }) :
        t("TRAINING_REPEAT_NUMERIC_ANSWER", {
            answerAsInt: answer,
            answerText: session.possibleAnswersString.split("|")[answer - 1]
        });

    const isCorrect = Number(session.correctAnswer) === Number(answer);
    const resultOutput = t(isCorrect ? "TRAINING_ANSWER_CORRECT" : "TRAINING_ANSWER_WRONG");
    return await finishQuestion(isCorrect, answerOutput + " " + resultOutput, context);
}

// How to answer the current question
function getAnswerHint({ handlerInput, session }) {
    const hint = handlerInput.t(session.questionType === config.questionType.YES_NO ?
        "FALLBACK_WHILE_TRAINING_YES_NO" : "FALLBACK_WHILE_TRAINING_NUMERIC");
    // If it's not the first time, offer a way to get past this question
    return session.notUnderstoodCount > 0 ? hint + " " + handlerInput.t("FALLBACK_SKIP_HINT") : hint;
}

// -------------------------------------------------------------------
// Handle input that does not fit to the current state

module.exports.handleNotUnderstood = async function handleNotUnderstood(context) {
    const { handlerInput, session } = context;
    const t = handlerInput.t;
    if (session.state === config.states.TRAINING) {
        return {
            speakOutput: `${t("FALLBACK_WHILE_TRAINING")} ${getAnswerHint(context)} ${t("FALLBACK_REPEAT_QUESTION")} ${session.questionTextWithAnswers}`,
            repromptOutput: session.questionTextWithAnswers,
            notUnderstood: true
        };
    }
    const errorText = t(session.state === config.states.STUDENT_NAME ? "FALLBACK_WHILE_NAME" : "FALLBACK_GENERIC");
    if (!session.repromptOutput) {
        // The user entered the skill with this request
        return { ...await module.exports.askForCourse(context, errorText), notUnderstood: true };
    }
    return {
        speakOutput: errorText + " " + session.repromptOutput,
        repromptOutput: session.repromptOutput,
        notUnderstood: true
    };
};

// -------------------------------------------------------------------
// Private functions: questions

async function getNextQuestion(context) {
    const { handlerInput, session, persistent } = context;
    if (session.questionNumber >= config.numQuestionsPerTraining) {
        return finishTraining(null, context);
    }
    const question = await getBestNextQuestion(context);
    if (question === null) {
        if (session.questionNumber === 0) {
            return await module.exports.askForCourse(context, handlerInput.t("ERROR_COURSE_WITHOUT_QUESTIONS", {
                currentTrainingName: persistent.currentTrainingName
            }));
        }
        return finishTraining(handlerInput.t("TRAINING_FINISHED_NO_MORE_QUESTIONS"), context);
    }

    session.questionNumber += 1;
    persistent.totalQuestionsAsked += 1;
    session.questionsAskedThisSession.push(question.QuestionId);

    // Depending on question type, modify the text for better speech output
    if (question.QuestionType === config.questionType.YES_NO) {
        // No possible answers provided by DB - add them here
        session.questionTextWithAnswers = question.QuestionText + " " + handlerInput.t("TRAINING_YES_NO_OPTIONS");
        session.possibleAnswersString = util.capitalizeFirstLetter(handlerInput.t("YES")) + "|" + util.capitalizeFirstLetter(handlerInput.t("NO"));
    } else {
        session.questionTextWithAnswers = question.QuestionText + convertPossibleAnswersForSpeech(question.PossibleAnswers);
        session.possibleAnswersString = question.PossibleAnswers;
    }
    session.questionId = question.QuestionId;
    session.questionType = question.QuestionType;
    session.correctAnswer = question.CorrectAnswer;
    session.questionText = question.QuestionText;

    return presentQuestion(context);
}

function presentQuestion({ handlerInput, session }) {
    uiHandler.showQuestionUi(session, handlerInput);
    return {
        speakOutput: handlerInput.t("TRAINING_QUESTION_INTRO", {
            questionNumber: session.questionNumber
        }) + session.questionTextWithAnswers,
        repromptOutput: session.questionTextWithAnswers
    };
}

function convertPossibleAnswersForSpeech(possibleAnswersString) {
    const possibleAnswers = possibleAnswersString.split("|");
    return " " + possibleAnswers.map((answerText, i) => `${i + 1}: ${answerText}`).join(", ") + ".";
}

// Get best question to ask the user, considering questions already asked this session as well as
// the overall correct/wrong ratio of questions in this training. Returns null if no question is left.
async function getBestNextQuestion({ session, persistent, userId, language }) {
    const trainingId = persistent.currentTrainingId;
    for (const questionId of await getQuestionIdsByPriority(userId, trainingId, session)) {
        const question = await dbHandler.getQuestion(trainingId, questionId, language);
        if (isValidQuestion(question)) {
            return question;
        }
        console.error(`Skipping invalid question ${questionId} of training ${trainingId}`);
    }
    return null;
}

function isValidQuestion(question) {
    return Boolean(question && question.QuestionText)
        && (question.QuestionType === config.questionType.YES_NO
            || (question.QuestionType === config.questionType.NUMERIC && Boolean(question.PossibleAnswers)));
}

async function getQuestionIdsByPriority(userId, trainingId, session) {
    const scores = new Map();
    for (const { QuestionId, CorrectCount = 0, WrongCount = 0 } of await dbHandler.getAnswersForUser(userId, trainingId)) {
        scores.set(QuestionId, CorrectCount - WrongCount);
    }
    // Questions that have never been asked get priority over questions
    // that have already been asked, but with a wrong answer.
    const getScore = questionId => scores.has(questionId) ? scores.get(questionId) : UNANSWERED_QUESTION_PRIORITY;
    // Make sure that the same question isn't asked twice in a session
    return session.questionList
        .filter(questionId => !session.questionsAskedThisSession.includes(questionId))
        .sort((a, b) => getScore(a) - getScore(b));
}

function finishTraining(preText, { handlerInput, session, persistent }) {
    session.state = config.states.FINISHED;
    session.prompt = config.prompts.TRAIN_AGAIN;
    persistent.finishedTrainings += 1;

    const summaryText = handlerInput.t("TRAINING_FINISHED", {
        score: session.score,
        questionNumber: session.questionNumber,
        finishedTrainings: persistent.finishedTrainings
    });
    const repromptOutput = handlerInput.t("TRAINING_RESTART_PROMPT");
    uiHandler.showFinishedUi(session.score, session.questionNumber, persistent.finishedTrainings, handlerInput);
    return {
        speakOutput: `${preText ? preText + " " : ""}${summaryText} ${repromptOutput}`,
        repromptOutput
    };
}
