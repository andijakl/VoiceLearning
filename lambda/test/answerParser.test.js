"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseAnswer, parseYesNo } = require("../answerParser.js");
const { questionType } = require("../config.js");

const intent = (spoken, name = "AnswerTextIntent") => ({ name, slots: { slot: { name: "slot", value: spoken } } });

// Expected: number of the option, null if the skill should ask again
for (const [language, options, answers] of [
    ["en", "Client to server|Server to client", { "server to client": 2, "client to server": 1, "client server": null }],
    ["de", "Vom Client zum Server|Vom Server zum Client", { "vom server zum client": 2 }],
    ["en", "One to many|Many to many|One to one", { "many to many": 2, "one to one": 3, "one to many": 1, "one": 1 }],
    ["en", "Java|JavaScript|PHP", { "java script": 2, "java": 1, "it is java": 1 }],
    ["en", "Type I error|Type II error", { "type two error": null }],
    ["en", "C|C++|C#", { "c sharp": 3, "c plus plus": 2, "c": 1 }],
    ["en", "HTTP|FTP|SMTP", {
        "http two": null, "it isn't HTTP": null, "I don't think it's HTTP": null, "neither http": null, "not http": null,
        "I think it's HTTP": 1, "the answer is FTP": 2, "the third one": 3, "two please": 2, "maybe two": 2, "the last one": 3
    }],
    ["de", "HTTP|FTP|SMTP", { "ohne http": null, "nicht http": null, "zwei bitte": 2, "vielleicht zwei": 2, "die letzte": 3, "das ist FTP": 2 }],
    ["en", "The first one|The last one|The most specific one", { "the last one": 2, "most specific": 3 }],
    ["de", "Die erste|Die letzte|Die spezifischste", { "die letzte": 2 }],
    ["en", "1989|1991|1995", { "1991": 2, "3": 3, "7": null }],
    ["en", "Cascading Style Sheets|Creative Style", { "style sheets": 1, "style": null }],
    ["en", "Is secure|Is not secure", { "secure": null, "it is secure": 1, "not secure": 2 }],
    // Position and text contradict each other
    ["en", "Second normal form|First normal form|Third normal form", { "first": null, "the first one": null, "first normal form": 2, "the third one": 3 }],
    ["de", "Zweite Normalform|Erste Normalform|Dritte Normalform", { "die erste": null, "die dritte": 3, "eins": 1 }],
    ["de", "Das letzte Element|Das erste Element|Alle Elemente", { "das erste": null, "das erste Element": 2 }],
    ["en", "First child|Last child|Only child", { "last": null, "the last one": null, "the first one": 1 }],
    ["en", "First|Second|Last|Third", { "the last one": 3, "last": 3 }],
    // Words without own meaning
    ["en", "Client to server|Server and client|Both", { "to": null, "and": null, "both": 3 }],
    ["en", "Used for styling|Runs in the browser|Needs a compiler|Stores data", { "for": null, "in the": null, "in the browser": 2, "styling": 1 }],
    ["de", "Auf dem Server|Im Browser|In der Datenbank", { "in": null, "auf": null, "in der Datenbank": 3, "Server": 1 }],
    ["en", "Class A|Class B|Class C", { "class": null, "class a": 1, "it is class a": 1, "class b": 2 }],
    ["en", "Doesn't work in Safari|Works in Safari", { "work in safari": null, "works in safari": 2, "doesn't work in safari": 1 }]
]) {
    test(`multiple choice (${language}): ${options}`, () => {
        for (const [spoken, expected] of Object.entries(answers)) {
            assert.equal(parseAnswer(intent(spoken), questionType.NUMERIC, options.split("|"), language).answer, expected, spoken);
        }
    });
}

test("plain yes and no only match the same option", () => {
    const parse = (name, options) => parseAnswer({ name }, questionType.NUMERIC, options, "en").answer;
    assert.equal(parse("AMAZON.NoIntent", ["No difference", "Speed", "Size"]), null);
    assert.equal(parse("AMAZON.NoIntent", ["Yes", "No", "It depends"]), 2);
});

test("true / false", () => {
    for (const [language, words, expected] of [
        ["en", ["absolutely true", "that is right", "of course", "yes please"], true],
        ["en", ["this is false", "not valid", "I think it's wrong"], false],
        ["en", ["I don't think that's true", "banana", "not sure if true"], null],
        ["de", ["ja genau", "natürlich", "ich glaube das stimmt", "das ist richtig"], true],
        ["de", ["ist falsch", "nicht gültig", "das stimmt nicht", "ich denke falsch"], false],
        ["de", ["ich glaube nicht dass das stimmt", "banane"], null]
    ]) {
        for (const word of words) {
            assert.equal(parseAnswer(intent(word), questionType.YES_NO, [], language).answer, expected, word);
        }
    }
});

test("\"that is correct\", with \"that\" recognized as the answer", () => {
    assert.equal(parseAnswer(intent("that", "TrueFalseAnswerIntent"), questionType.YES_NO, [], "en").answer, true);
    assert.equal(parseAnswer(intent("das", "TrueFalseAnswerIntent"), questionType.YES_NO, [], "de").answer, true);
    // Not clear enough for questions like whether to delete all data
    assert.equal(parseYesNo(intent("that", "TrueFalseAnswerIntent"), "en"), null);
});

test("skip phrases in any slot", () => {
    for (const [language, words] of [
        ["en", ["skip", "skip it", "I don't know", "no idea", "next question"]],
        ["de", ["überspringen", "weiß nicht", "das weiß ich nicht", "keine Ahnung", "nächste Frage"]]
    ]) {
        for (const word of words) {
            for (const type of Object.values(questionType)) {
                assert.equal(parseAnswer(intent(word, "ChooseCourseIntent"), type, ["HTTP", "FTP"], language).isSkip, true, word);
            }
        }
    }
    assert.equal(parseAnswer(intent("I don't know"), questionType.NUMERIC, ["I don't know", "FTP"], "en").answer, 1);
});
