"use strict";
const config = require("./config.js");
const util = require("./util");
const aplWelcomeDocument = require("./response/display/welcome/document.json");
const aplChooseCourseDocument = require("./response/display/choose_course/document.json");
const aplTrainingQuestionDocument = require("./response/display/training_q/document.json");
const aplFinishedDocument = require("./response/display/training_finished/document.json");

// Includes the question, to recognize taps that belong to a question that is already answered
module.exports.getQuestionToken = function getQuestionToken(questionId) {
    return `${config.aplTokens.QUESTION}-${questionId}`;
};

/**
 * Show a training question together with its possible answers.
 * @param {Object} question - Question data as stored in the session attributes
 * @param {Object} handlerInput - Alexa handler input object
 */
module.exports.showQuestionUi = function showQuestionUi(question, handlerInput) {
    const isYesNo = question.questionType === config.questionType.YES_NO;
    const dataSources = {
        multipleChoiceTemplateData: {
            "type": "object",
            "properties": {
                "backgroundImage": config.images.BACKGROUND,
                "primaryText": util.toDisplayText(question.questionText),
                "choices": question.possibleAnswersString.split("|").map(util.toDisplayText),
                "choiceListType": "number",
                "headerAttributionImage": config.images.HEADER_LOGO,
                "footerHintText": handlerInput.t(isYesNo ? "UI_HINT_YES_NO" : "UI_HINT_NUMERIC")
            }
        }
    };
    util.addAplIfSupported(handlerInput, module.exports.getQuestionToken(question.questionId), aplTrainingQuestionDocument, dataSources);
};

/**
 * Show the list of available courses.
 * @param {Array<string>} availableTrainings - Names of the available courses
 * @param {Object} handlerInput - Alexa handler input object
 */
module.exports.showChooseCourseUi = function showChooseCourseUi(availableTrainings, handlerInput) {
    const dataSources = {
        textListData: {
            title: handlerInput.t("UI_AVAILABLE_COURSES_TITLE"),
            "listItems": availableTrainings.map(item => ({ "primaryText": util.toDisplayText(item) }))
        }
    };
    util.addAplIfSupported(handlerInput, config.aplTokens.CHOOSE_COURSE, aplChooseCourseDocument, dataSources);
};

/**
 * Show the results of a finished training.
 * @param {number} score - Number of correct answers
 * @param {number} questions - Number of questions asked
 * @param {number} finishedTrainings - Number of trainings the user has finished so far
 * @param {Object} handlerInput - Alexa handler input object
 */
module.exports.showFinishedUi = function showFinishedUi(score, questions, finishedTrainings, handlerInput) {
    const dataSources = {
        data: {
            headerTitle: handlerInput.t("TITLE"),
            headline: handlerInput.t("UI_TRAINING_FINISHED_HEADLINE"),
            trainingSummary: handlerInput.t("UI_TRAINING_FINISHED_TEXT", {
                score: score,
                questionNumber: questions,
                finishedTrainings: finishedTrainings
            }),
            buttonAgain: handlerInput.t("UI_TRAINING_FINISHED_BUTTON_AGAIN"),
            buttonEnd: handlerInput.t("UI_TRAINING_FINISHED_BUTTON_END")
        }
    };
    util.addAplIfSupported(handlerInput, config.aplTokens.FINISHED, aplFinishedDocument, dataSources);
};

/**
 * Show the welcome screen.
 * @param {boolean} welcomeBack - Whether this is a returning user
 * @param {string|null} availableTrainings - Names of the available courses; null if the user can resume a course
 * @param {number} finishedTrainings - Number of trainings the user has finished so far
 * @param {number} totalQuestionsAsked - Number of questions the user was asked so far
 * @param {Object} handlerInput - Alexa handler input object
 */
module.exports.showWelcomeUi = function showWelcomeUi(welcomeBack, availableTrainings, finishedTrainings, totalQuestionsAsked, handlerInput) {
    // Only show number of finished trainings if user has already finished at least one.
    const finishedTrainingsText = finishedTrainings > 0 ?
        handlerInput.t("UI_WELCOME_FINISHED_TRAININGS", {
            finishedTrainings: finishedTrainings,
            totalQuestionsAsked: totalQuestionsAsked
        }) :
        null;

    const dataSources = {
        data: {
            headerTitle: handlerInput.t("TITLE"),
            primaryText: welcomeBack ?
                handlerInput.t("UI_WELCOME_PERSONALIZED") :
                handlerInput.t("UI_WELCOME"),
            secondaryText: finishedTrainingsText,
            footerHintText: availableTrainings ?
                handlerInput.t("UI_HINT_CHOOSE_COURSE", {
                    availableTrainings: availableTrainings
                }) :
                handlerInput.t("UI_HINT_RESUME_START_ANOTHER")
        }
    };
    util.addAplIfSupported(handlerInput, config.aplTokens.WELCOME, aplWelcomeDocument, dataSources);
};
