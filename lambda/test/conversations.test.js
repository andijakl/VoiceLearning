"use strict";
const { test, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const SkillSimulator = require("./skillSimulator.js");
const en = require("../i18n/en.js").translation;
const de = require("../i18n/de.js").translation;

const RETURNING_USER = {
    currentTrainingId: 1, currentTrainingName: "Web Technologies", startedTrainings: 3, finishedTrainings: 1,
    totalQuestionsAsked: 9, totalCorrectAnswers: 3, totalWrongAnswers: 3, answersForTrainings: {}
};
const question = (QuestionText, PossibleAnswers, CorrectAnswer) =>
    [{ TrainingId: 1, QuestionId: 1, QuestionType: PossibleAnswers ? 2 : 1, CorrectAnswer, QuestionText, PossibleAnswers }];

// Start a training as a user who doesn't need the introduction
async function startTraining(options) {
    const skill = new SkillSimulator({ user: RETURNING_USER, ...options });
    await skill.launch();
    const response = await skill.intent("ChooseCourseIntent", "web");
    return { skill, response };
}

beforeEach(() => {
    mock.method(console, "log", () => {});
    mock.method(console, "error", () => {});
});

test("complete training with yes/no and multiple choice questions", async () => {
    const skill = new SkillSimulator();
    let response = await skill.launch();
    assert.match(response.speech, /3D Visualization or Web Technologies/);
    response = await skill.intent("ChooseCourseIntent", "web tech");
    assert.match(response.speech, /ask you 3 questions.*Question 1: HTML is a markup language\. True or false\?/);
    assert.match(response.directive.token, /^questionToken/);
    response = await skill.intent("TrueFalseAnswerIntent", "true");
    assert.match(response.speech, /You said true\. Congratulations.*Question 2/);
    response = await skill.intent("NumericAnswerIntent", "2");
    assert.match(response.speech, /answer 2: Cascading Style Sheets\. Congratulations.*Question 3/);
    response = await skill.intent("AMAZON.YesIntent");
    assert.match(response.speech, /was wrong.*score of 2 out of 3.*train again\?/);
    assert.equal(response.reprompt, en.TRAINING_RESTART_PROMPT);
    assert.equal(response.directive.token, "finishedToken");
    response = await skill.intent("AMAZON.NoIntent");
    assert.equal(response.speech, en.TRAINING_FINISHED_NO_RESTART);
    assert.equal(response.isEnded, true);
    assert.equal(response.reprompt, null);
});

for (const [locale, words, expected] of [
    ["en-US", ["true", "right", "correct", "valid"], /You said true\. Congratulations/],
    ["en-US", ["false", "wrong", "not true", "incorrect"], /You said false\. Sorry/],
    ["de-DE", ["wahr", "richtig", "korrekt", "stimmt"], /Du hast Richtig gesagt\. Gratulation/],
    ["de-DE", ["falsch", "nicht richtig", "stimmt nicht", "ungültig"], /Du hast Falsch gesagt\. Deine Antwort ist leider falsch/]
]) {
    test(`${locale}: ${words.join(", ")}`, async () => {
        for (const intentName of ["TrueFalseAnswerIntent", "AnswerTextIntent", "ChooseCourseIntent"]) {
            for (const word of words) {
                const { skill } = await startTraining({ locale });
                assert.match((await skill.intent(intentName, word)).speech, expected, `${intentName}: ${word}`);
            }
        }
    });
}

test("multiple choice: number, position or text of the answer", async () => {
    for (const [locale, intentName, spoken, isAccepted = true] of [
        ["en-US", "NumericAnswerIntent", "2"],
        ["en-US", "AnswerTextIntent", "the second one"],
        ["en-US", "AnswerTextIntent", "two"],
        ["en-US", "AnswerTextIntent", "cascading style sheets"],
        ["en-US", "ChooseCourseIntent", "style sheets"],
        ["de-DE", "AnswerTextIntent", "die zweite"],
        ["de-DE", "AnswerTextIntent", "Antwort zwei"],
        ["en-US", "NumericAnswerIntent", "7", false],
        ["en-US", "NumericAnswerIntent", "?", false],
        ["en-US", "AnswerTextIntent", undefined, false],
        ["en-US", "AnswerTextIntent", "not style sheets", false],
        ["en-US", "AnswerTextIntent", "no idea what", false],
        ["en-US", "AMAZON.YesIntent", undefined, false]
    ]) {
        const { skill } = await startTraining({ locale, questions: question("What defines styles?", "HTML|Cascading Style Sheets|SQL", 2) });
        const response = await skill.intent(intentName, spoken);
        const label = `${intentName}: ${spoken}`;
        if (isAccepted) {
            assert.match(response.speech, /Congratulations|Gratulation/, label);
        } else {
            assert.doesNotMatch(response.speech, /NaN|undefined|null/, label);
            assert.match(response.speech, /What defines styles\?/, label);
            assert.match(response.reprompt, /What defines styles\?/, label);
            assert.equal(skill.answers.length, 0, label);
        }
    }
});

test("multiple choice: answers that are numbers or contain each other", async () => {
    let { skill } = await startTraining({ questions: question("When?", "1989|1991|1995", 2) });
    assert.match((await skill.intent("NumericAnswerIntent", "1991")).speech, /answer 2: 1991\. Congratulations/);
    ({ skill } = await startTraining({ questions: question("Which?", "HTTP|HTTP two|Neither", 1) }));
    assert.match((await skill.intent("AnswerTextIntent", "HTTP")).speech, /answer 1: HTTP\. Congratulations/);
});

test("yes/no questions only accept the numbers one and two", async () => {
    const { skill } = await startTraining();
    assert.match((await skill.intent("NumericAnswerIntent", "3")).speech, /not valid.*HTML is a markup language/);
    assert.match((await skill.intent("NumericAnswerIntent", "1")).speech, /Congratulations/);
});

test("all intents keep the conversation going in all states", async () => {
    const setups = {
        newSession: async () => {},
        launched: async skill => skill.launch(),
        training: async skill => { await skill.launch(); await skill.intent("ChooseCourseIntent", "web"); },
        finished: async skill => { await skill.launch(); await skill.intent("ChooseCourseIntent", "3d graphics"); await skill.intent("AMAZON.YesIntent"); }
    };
    for (const locale of ["en-US", "de-DE"]) {
        const { intents } = require(`../../skill-package/interactionModels/custom/${locale}.json`).interactionModel.languageModel;
        for (const user of [undefined, RETURNING_USER]) {
            for (const [state, setup] of Object.entries(setups)) {
                for (const { name } of intents) {
                    for (const spoken of [undefined, "banana"]) {
                        const skill = new SkillSimulator({ locale, user });
                        await setup(skill);
                        const label = `${locale}, ${state}, ${name}, ${spoken}`;
                        const { speech, reprompt, isEnded } = await skill.intent(name, spoken);
                        assert.ok(speech, label);
                        assert.doesNotMatch(speech + reprompt, /undefined|NaN|\{\{|null null/, label);
                        assert.ok(!speech.includes(locale === "en-US" ? en.ERROR : de.ERROR), label);
                        assert.equal(isEnded, !reprompt, label);
                        if (state === "training" && !isEnded) {
                            assert.match(reprompt, /\?|\d: /, label);
                        }
                    }
                }
            }
        }
    }
});

test("skipped questions count as wrong", async () => {
    const { skill } = await startTraining();
    assert.match((await skill.intent("SkipQuestionIntent")).speech, /No problem.*Question 2/);
    assert.equal(skill.answers[0].WrongCount, 1);
});

test("offers to skip if the user is not understood repeatedly", async () => {
    const { skill } = await startTraining();
    assert.ok(!(await skill.intent("AMAZON.FallbackIntent")).speech.includes(en.FALLBACK_SKIP_HINT));
    assert.ok((await skill.intent("AMAZON.FallbackIntent")).speech.includes(en.FALLBACK_SKIP_HINT));
    await skill.intent("AMAZON.YesIntent");
    assert.ok(!(await skill.intent("AMAZON.FallbackIntent")).speech.includes(en.FALLBACK_SKIP_HINT));
});

test("help, repeat and continue ask the current question again", async () => {
    for (const name of ["AMAZON.HelpIntent", "AMAZON.RepeatIntent", "ResumeCourseIntent"]) {
        const { skill } = await startTraining();
        assert.match((await skill.intent(name)).speech, /HTML is a markup language\. True or false\?$/, name);
    }
});

test("training continues after the session timed out", async () => {
    for (const intentName of ["AMAZON.YesIntent", "ResumeCourseIntent"]) {
        const { skill } = await startTraining();
        await skill.intent("AMAZON.YesIntent");
        await skill.send({ type: "SessionEndedRequest", reason: "EXCEEDED_MAX_REPROMPTS" });
        skill.newSession();
        assert.match((await skill.launch()).speech, /resume your last course Web Technologies/);
        let response = await skill.intent(intentName);
        assert.match(response.speech, /Resuming course Web Technologies\. Question 2: What defines styles\?/);
        assert.match(response.directive.token, /^questionToken/);
        await skill.intent("NumericAnswerIntent", "2");
        response = await skill.intent("AMAZON.NoIntent");
        assert.match(response.speech, /score of 3 out of 3/);
        assert.equal(skill.user.activeTraining, undefined);
    }
});

test("interrupted training is not continued in another language", async () => {
    const { skill } = await startTraining();
    await skill.intent("AMAZON.YesIntent");
    skill.newSession();
    skill.locale = "de-DE";
    await skill.launch();
    assert.match((await skill.intent("AMAZON.YesIntent")).speech, /Frage 1:/);
});

test("returning user: yes resumes the last course, no offers the other courses", async () => {
    let skill = new SkillSimulator({ user: { ...RETURNING_USER } });
    await skill.launch();
    assert.match((await skill.intent("AMAZON.YesIntent")).speech, /Resuming course Web Technologies\. Question 1/);
    skill = new SkillSimulator({ user: { ...RETURNING_USER } });
    await skill.launch();
    const response = await skill.intent("AMAZON.NoIntent");
    assert.match(response.speech, /choose one of these courses/);
    assert.equal(response.isEnded, false);
});

test("welcome back: first, last and other refer to the question, not to the list of courses", async () => {
    const user = { ...RETURNING_USER, currentTrainingId: 2, currentTrainingName: "3D Visualization" };
    for (const [locale, words, expected] of [
        ["en-US", ["the last one", "my last course", "the last course", "the first one"], /^Resuming course 3D Visualization/],
        ["en-US", ["another one", "the other one", "another course", "a different one"], /^Please choose one of these courses/],
        ["de-DE", ["den letzten", "den letzten Kurs", "die erste"], /^Setze den Kurs 3D Visualization fort/],
        ["de-DE", ["einen anderen", "einen anderen Kurs"], /^Bitte wähle einen der folgenden Kurse/]
    ]) {
        for (const word of words) {
            const skill = new SkillSimulator({ locale, user });
            await skill.launch();
            assert.match((await skill.intent("ChooseCourseIntent", word)).speech, expected, word);
        }
    }
});

test("repeat always repeats the question that yes and no refer to", async () => {
    const skill = new SkillSimulator({ user: RETURNING_USER });
    await skill.launch();
    const { reprompt } = await skill.intent("ChooseCourseIntent", "biology");
    assert.equal((await skill.intent("AMAZON.RepeatIntent")).speech, reprompt);
});

test("course without questions does not replace the last course", async () => {
    let { skill } = await startTraining({ questions: question("HTML is a markup language.", undefined, 1) });
    skill.newSession();
    await skill.launch();
    assert.match((await skill.intent("ChooseCourseIntent", "3d graphics")).speech, /no questions available for the course 3D/);
    assert.equal(skill.user.currentTrainingName, "Web Technologies");
    assert.match((await skill.intent("ResumeCourseIntent")).speech, /Question 1: HTML/);

    // The questions of the last course have been removed
    skill = new SkillSimulator({ user: RETURNING_USER, questions: [] });
    await skill.launch();
    await skill.intent("AMAZON.YesIntent");
    skill.newSession();
    assert.match((await skill.launch()).speech, /^Hi and welcome/);
});

test("tapping an answer after the session timed out", async () => {
    const { skill } = await startTraining();
    skill.newSession();
    assert.match((await skill.tap("ListItemSelected", 1, "True")).speech, /Congratulations.*Question 2/);
});

test("tapping the buttons of the finished screen after the session timed out", async () => {
    const { skill } = await startTraining({ questions: question("HTML is a markup language.", undefined, 1) });
    await skill.intent("AMAZON.YesIntent");
    skill.newSession();
    assert.match((await skill.tap("trainAgain", 1)).speech, /^Restarting course Web Technologies/);
    await skill.intent("AMAZON.YesIntent");
    skill.newSession();
    assert.equal((await skill.tap("trainAgain", 0)).isEnded, true);
});

test("choosing a course", async () => {
    for (const [intentName, spoken, expected] of [
        ["ChooseCourseIntent", "web technologies course", /You chose the course: Web Technologies/],
        ["ChooseCourseIntent", "course one", /You chose the course: 3D Visualization/],
        ["NumericAnswerIntent", "2", /You chose the course: Web Technologies/],
        ["AnswerTextIntent", "the first one", /You chose the course: 3D Visualization/],
        ["AnswerTextIntent", "Web Technologies", /You chose the course: Web Technologies/],
        ["ChooseCourseIntent", "biology", /couldn't find the course biology\. Please choose one of/],
        ["ChooseCourseIntent", undefined, /did not get which course.*Please choose one of/],
        ["AMAZON.YesIntent", undefined, /^Please choose one of/]
    ]) {
        const skill = new SkillSimulator();
        await skill.launch();
        assert.match((await skill.intent(intentName, spoken)).speech, expected);
    }
});

test("start a course without launching the skill first", async () => {
    const skill = new SkillSimulator();
    assert.match((await skill.intent("ChooseCourseIntent", "web")).speech, /You chose the course: Web Technologies.*Question 1/);
});

test("course that is only available in another language", async () => {
    const trainings = [
        { TrainingId: 2, TrainingName: "3D Visualization", Languages: new Set(["en"]) },
        { TrainingId: 1, TrainingName: "Web Technologies", Languages: new Set(["en", "de"]) }
    ];
    const skill = new SkillSimulator({ locale: "de-DE", trainings });
    assert.match((await skill.launch()).speech, /folgendem Kurs helfen: Web Technologies/);
    assert.match((await skill.intent("AMAZON.YesIntent")).speech, /Du hast den Kurs Web Technologies gewählt/);
});

test("switch to another course after finishing a training", async () => {
    const { skill } = await startTraining({ questions: [
        ...question("HTML is a markup language.", undefined, 1),
        { TrainingId: 2, QuestionId: 1, QuestionType: 1, CorrectAnswer: 1, QuestionText: "A cube has six sides." }
    ] });
    await skill.intent("AMAZON.YesIntent");
    assert.match((await skill.intent("ListCoursesIntent")).speech, /available courses: 3D Visualization or Web Technologies/);
    assert.match((await skill.intent("ChooseCourseIntent", "3d graphics")).speech, /You chose the course: 3D Visualization.*A cube/);
});

test("missing courses and questions", async () => {
    let skill = new SkillSimulator({ trainings: [] });
    assert.deepEqual(await skill.launch(), { speech: en.NO_COURSES_AVAILABLE, reprompt: null, isEnded: true, directive: undefined });
    skill = new SkillSimulator({ questions: [] });
    await skill.launch();
    assert.match((await skill.intent("ChooseCourseIntent", "web")).speech, /no questions available for the course Web Technologies\. Please choose/);

    // Question 9 was answered, but doesn't exist anymore
    skill = new SkillSimulator({ user: RETURNING_USER, questions: question("HTML is a markup language.", undefined, 1) });
    skill.answers = [{ UserTrainingId: "test-user#1", QuestionId: 9, WrongCount: 50 }];
    await skill.launch();
    assert.match((await skill.intent("AMAZON.YesIntent")).speech, /Question 1: HTML/);
});

test("special characters result in valid SSML", async () => {
    const { skill, response } = await startTraining({ questions: question("Does <p> & <audio> need <lang xml:lang=\"en-US\">closing tags</lang>?", "Yes & no|a < b", 2) });
    assert.match(response.speech, /Does &lt;p&gt; &amp; &lt;audio&gt; need <lang xml:lang="en-US">closing tags<\/lang>\? 1: Yes &amp; no, 2: a &lt; b\./);
    assert.equal(response.directive.datasources.multipleChoiceTemplateData.properties.primaryText, "Does &lt;p&gt; &amp; &lt;audio&gt; need closing tags?");
    assert.match((await skill.intent("AMAZON.RepeatIntent")).speech, /&lt;p&gt; &amp; &lt;audio/);
});

test("answers with speech markup can be answered with their text", async () => {
    const { skill } = await startTraining({ questions: question("What defines styles?", "HTML|<sub alias=\"Cascading Style Sheets\">CSS</sub>|SQL", 2) });
    assert.match((await skill.intent("AnswerTextIntent", "CSS")).speech, /answer 2: <sub alias="Cascading Style Sheets">CSS<\/sub>\. Congratulations/);
});

test("answers by touch, ignoring taps on outdated questions", async () => {
    const { skill } = await startTraining();
    const firstToken = skill.token;
    assert.match((await skill.tap("ListItemSelected", 1, "True")).speech, /Congratulations.*Question 2/);
    skill.token = firstToken;
    assert.match((await skill.tap("ListItemSelected", 1, "True")).speech, /^What defines styles/);
    assert.equal(skill.answers.length, 1);
});

test("end the training by touch", async () => {
    const { skill } = await startTraining({ questions: question("HTML is a markup language.", undefined, 1) });
    await skill.intent("AMAZON.YesIntent");
    const response = await skill.tap("trainAgain", 0);
    assert.equal(response.speech, en.TRAINING_FINISHED_NO_RESTART);
    assert.equal(response.isEnded, true);
});

test("database errors do not lose the current question", async () => {
    const { skill } = await startTraining();
    skill.failing.add("GetCommand:LearningAssistantQuestions");
    let response = await skill.intent("AMAZON.YesIntent");
    assert.equal(response.speech, `${en.ERROR} HTML is a markup language. True or false?`);
    skill.failing.clear();
    assert.equal(skill.answers.length, 0);
    response = await skill.intent("AMAZON.YesIntent");
    assert.match(response.speech, /Congratulations.*Question 2/);
    assert.equal(skill.answers.length, 1);

    skill.failing.add("GetCommand");
    await skill.intent("NumericAnswerIntent", "2");
    response = await skill.intent("NumericAnswerIntent", "2");
    assert.equal(response.speech, en.ERROR_REPEATED);
    assert.equal(response.isEnded, true);
});

test("only consecutive database errors end the session", async () => {
    const { skill } = await startTraining();
    for (let i = 0; i < 3; i++) {
        skill.failing.add("GetCommand");
        assert.equal((await skill.intent("AMAZON.RepeatIntent")).isEnded, false);
        skill.failing.clear();
        assert.match((await skill.intent("AMAZON.RepeatIntent")).speech, /^HTML is a markup language/);
    }
});

test("training continues if progress can't be saved", async () => {
    const { skill } = await startTraining();
    ["PutCommand", "UpdateCommand", "QueryCommand:LearningAssistantAnswers"].forEach(name => skill.failing.add(name));
    assert.match((await skill.intent("AMAZON.YesIntent")).speech, /Congratulations.*Question 2/);
});

test("deleting data needs a confirmation and removes everything", async () => {
    const { skill } = await startTraining({ questions: question("HTML is a markup language.", undefined, 1) });
    await skill.intent("AMAZON.YesIntent");
    assert.match((await skill.intent("DeleteDataIntent")).speech, /really want to delete/);
    assert.match((await skill.intent("AMAZON.NoIntent")).speech, /keep your data/);
    assert.ok(skill.user);
    assert.equal(skill.answers.length, 1);

    await skill.intent("DeleteDataIntent");
    assert.match((await skill.intent("AnswerTextIntent", "maybe yes")).speech, /really want to delete/);
    assert.ok(skill.user);

    skill.failing.add("BatchWriteCommand");
    await skill.intent("DeleteDataIntent");
    assert.match((await skill.intent("AMAZON.YesIntent")).speech, /something went wrong/);
    skill.failing.clear();

    const response = await skill.intent("AMAZON.YesIntent");
    assert.equal(response.speech, en.DELETE_DATA_CONFIRMED);
    assert.equal(response.isEnded, true);
    assert.equal(skill.user, undefined);
    assert.equal(skill.answers.length, 0);
});

test("works without a screen", async () => {
    const { response } = await startTraining({ hasScreen: false });
    assert.equal(response.directive, undefined);
    assert.match(response.speech, /Question 1/);
});

test("both languages contain the same texts", () => {
    assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
});
