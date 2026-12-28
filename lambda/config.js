"use strict";
module.exports = {
    // Region of the DynamoDB tables; independent of the region the Lambda function runs in
    awsRegion: "eu-west-1",
    states: {
        STUDENT_NAME: "_STUDENT_NAME",
        CHOOSE_COURSE: "_CHOOSE_COURSE",
        TRAINING: "_TRAINING",
        FINISHED: "_FINISHED",
    },
    // The question the skill asked last, outside of training questions.
    // Determines what "yes" and "no" refer to.
    prompts: {
        CHOOSE: "CHOOSE",
        START_SINGLE: "START_SINGLE",
        RESUME: "RESUME",
        TRAIN_AGAIN: "TRAIN_AGAIN",
        CONFIRM_DELETE: "CONFIRM_DELETE"
    },
    questionType: {
        YES_NO: 1,
        NUMERIC: 2
    },
    numQuestionsPerTraining: 5,
    useStudentName: false,
    aplTokens: {
        QUESTION: "questionToken",
        WELCOME: "welcomeToken",
        CHOOSE_COURSE: "chooseCourseToken",
        FINISHED: "finishedToken"
    },
    images: {
        BACKGROUND: "https://alexa-voice-learning-images.s3.eu-west-1.amazonaws.com/VoiceLearning-Cap-Large-Blue.png",
        HEADER_LOGO: "https://alexa-voice-learning-images.s3.eu-west-1.amazonaws.com/VoiceLearningSkill.png"
    }
};
