"use strict";
const config = require("./config.js");

// Finds out what the user meant, independent of the intent that Alexa selected. Short answers
// like "right", "two" or "CSS" fit to several intents, so the intent alone is not reliable.
// If the meaning is not clear, the result is null: asking again is better than a wrong score.
//
// All words in these lists are normalized: lower case, without accents and punctuation.

const TRUE_PHRASES = {
    en: ["yes", "true", "yeah", "yep", "right", "correct", "valid", "sure", "of course", "exactly"],
    de: ["ja", "wahr", "richtig", "korrekt", "stimmt", "gultig", "zutreffend", "trifft zu", "genau", "ja genau",
        "naturlich", "ja naturlich", "klar", "true"]
};
const FALSE_PHRASES = {
    en: ["no", "false", "nope", "wrong", "incorrect", "untrue", "invalid", "not true", "not right", "not correct", "not valid"],
    de: ["nein", "falsch", "unwahr", "inkorrekt", "unkorrekt", "ungultig", "nicht wahr", "nicht richtig",
        "nicht korrekt", "nicht gultig", "nicht zutreffend", "stimmt nicht", "trifft nicht zu", "false"]
};
const SKIP_PHRASES = {
    en: ["skip", "skip question", "pass", "next", "next question", "dont know", "do not know", "no idea", "have no idea", "not sure", "im not sure"],
    de: ["uberspringen", "frage uberspringen", "uberspringe", "uberspring", "passe", "nachste frage", "weiss nicht", "nicht sicher",
        "bin nicht sicher", "keine ahnung", "habe keine ahnung"]
};
// Alexa may use these as slot value for phrases like "that is correct"
const PRONOUNS = { en: ["that", "it", "this"], de: ["das", "es"] };

// Position in the array corresponds to the number
const CARDINALS = {
    en: ["zero", "one", "two", "three", "four", "five", "six"],
    de: ["null", "eins", "zwei", "drei", "vier", "funf", "sechs"]
};
const ORDINALS = {
    en: [[], ["first"], ["second"], ["third"], ["fourth"], ["fifth"], ["sixth"]],
    de: [[], ...["erste", "zweite", "dritte", "vierte", "funfte", "sechste"].map(word => [word, word + "n", word + "s", word + "r", word + "ns"])]
};
const LAST_WORDS = { en: ["last"], de: ["letzte", "letzten", "letztes", "letzter"] };
const OTHER_WORDS = {
    en: ["other", "another", "different", "new"],
    de: ["andere", "anderen", "anderer", "anderes", "neue", "neuen", "neuer", "neues"]
};

// Words that do not change the meaning of what the user said
const FILLER_WORDS = {
    en: ["the", "a", "an", "is", "it", "its", "that", "thats", "this", "answer", "i", "think", "would", "say", "please",
        "absolutely", "definitely"],
    de: ["der", "die", "das", "den", "ein", "eine", "einen", "ist", "es", "antwort", "ich", "denke", "glaube", "wurde",
        "sagen", "bitte", "absolut"]
};
// Fine for the answer to a question, but not to confirm something that can't be undone
const UNCERTAIN_WORDS = { en: ["maybe", "probably"], de: ["vielleicht", "wahrscheinlich"] };
// Additional filler words if the user selects something by its position
const POSITION_FILLER_WORDS = {
    en: ["number", "option", "course", "training", "my"],
    de: ["nummer", "option", "kurs", "training", "mein", "meinen"]
};
const NEGATIONS = ["not", "no", "never", "without", "none", "neither", "nor", "cannot", "cant", "dont", "doesnt", "didnt", "isnt",
    "arent", "wasnt", "wont", "nicht", "kein", "keine", "keinen", "keiner", "keins", "keines", "nie", "ohne", "weder"];
// Words that are not sufficient to recognize an option
const FUNCTION_WORDS = ["the", "a", "an", "and", "or", "to", "too", "for", "of", "in", "on", "at", "by", "with", "from", "as", "is", "are", "be",
    "it", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "und", "oder", "zu", "zum", "zur", "fur", "von",
    "vom", "in", "im", "ins", "auf", "an", "am", "bei", "mit", "aus", "als", "ist", "sind", "es"];

// -------------------------------------------------------------------
// Text handling

function getTokens(text) {
    return String(text).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
        .replace(/ß/g, "ss").replace(/['’]/g, "")
        // Names like C++ and C#
        .replace(/\+/g, " plus ").replace(/#/g, " sharp ")
        .split(/[^\p{L}\p{N}]+/u).filter(token => token !== "");
}

function removeWords(tokens, words) {
    return tokens.filter(token => !words.includes(token));
}

function getFillerWords(language) {
    return [...FILLER_WORDS[language], ...UNCERTAIN_WORDS[language]];
}

// Text without filler words
function getPhrase(text, fillerWords) {
    return removeWords(getTokens(text), fillerWords).join(" ");
}

// The text itself, followed by all versions with less filler words at the start and the end.
// The last one does not have any filler words there. Those in between belong to the content.
function getTrimmedVersions(text, fillerWords) {
    const tokens = getTokens(text);
    const isContent = token => !fillerWords.includes(token);
    const first = tokens.findIndex(isContent);
    if (first < 0) {
        return [tokens];
    }
    const last = tokens.findLastIndex(isContent);
    const versions = [];
    for (let start = 0; start <= first; start++) {
        for (let end = tokens.length; end > last; end--) {
            versions.push(tokens.slice(start, end));
        }
    }
    return versions;
}

// Index of the only element that fulfills the condition; null if there is none or if it's ambiguous
function findOnly(items, condition) {
    const matches = [...items.keys()].filter(i => condition(items[i]));
    return matches.length === 1 ? matches[0] : null;
}

// What the user said, starting with the actual words. Yes and no intents do not have any slots.
function getCandidates(intent, language) {
    if (intent.name === "AMAZON.YesIntent") {
        return [TRUE_PHRASES[language][0]];
    }
    if (intent.name === "AMAZON.NoIntent") {
        return [FALSE_PHRASES[language][0]];
    }
    const slot = Object.values(intent.slots || {}).find(({ value }) => value && value !== "?");
    if (!slot) {
        return [];
    }
    const authorities = (slot.resolutions && slot.resolutions.resolutionsPerAuthority) || [];
    const match = authorities.find(({ status }) => status && status.code === "ER_SUCCESS_MATCH");
    // The canonical value is the "original" slot value, not the spoken synonym
    return match ? [slot.value, match.values[0].value.name] : [slot.value];
}

// Result of the first function that finds something for one of the candidates
function firstResult(candidates, ...parsers) {
    for (const candidate of candidates) {
        for (const parse of parsers) {
            const result = parse(candidate);
            if (result !== null) {
                return result;
            }
        }
    }
    return null;
}

// -------------------------------------------------------------------
// Find the meaning of a text

function parseBoolean(text, language, fillerWords = getFillerWords(language)) {
    const phrase = getPhrase(text, fillerWords);
    if (TRUE_PHRASES[language].includes(phrase)) {
        return true;
    }
    return FALSE_PHRASES[language].includes(phrase) ? false : null;
}

// The only relevant word of texts like "option two" or "the second one"
function getPositionWord(text, language) {
    const tokens = removeWords(getTokens(text), [...getFillerWords(language), ...POSITION_FILLER_WORDS[language]]);
    if (language === "en" && tokens.length === 2 && tokens[1] === "one") {
        tokens.pop();
    }
    return tokens.length === 1 ? tokens[0] : null;
}

// Index of the option for texts like "two" or "option 2"
function findByNumber(text, numOptions, language) {
    const word = getPositionWord(text, language);
    const number = word !== null && /^\d+$/.test(word) ? parseInt(word, 10) : CARDINALS[language].indexOf(word);
    return number >= 1 && number <= numOptions ? number - 1 : null;
}

// Index of the option for texts like "the second one" or "the last one"
function findByPosition(text, numOptions, language) {
    const word = getPositionWord(text, language);
    if (LAST_WORDS[language].includes(word)) {
        return numOptions - 1;
    }
    const number = ORDINALS[language].findIndex(words => words.includes(word));
    return number >= 1 && number <= numOptions ? number - 1 : null;
}

// Index of the option with this text. Ignores spaces, as Alexa might for example return "java script".
function findExactText(text, options, fillerWords) {
    const optionTexts = options.map(option => getTokens(option).join(""));
    const [spoken, ...trimmed] = getTrimmedVersions(text, fillerWords).map(tokens => tokens.join(""));
    const exact = findOnly(optionTexts, option => option === spoken);
    return exact !== null ? exact : findOnly(optionTexts, option => trimmed.includes(option));
}

// Index of the only option that contains the text, like "style sheets" for "Cascading Style Sheets"
function findPartialText(text, options, fillerWords) {
    const tokens = getTrimmedVersions(text, fillerWords).at(-1);
    if (tokens.every(token => FUNCTION_WORDS.includes(token) || fillerWords.includes(token))) {
        return null;
    }
    const isNegated = words => words.some(word => NEGATIONS.includes(word));
    const index = findOnly(options, option => ` ${getTokens(option).join(" ")} `.includes(` ${tokens.join(" ")} `));
    // A different negation might reverse the meaning
    return index !== null && isNegated(getTokens(options[index])) === isNegated(tokens) ? index : null;
}

// Like findByPosition, but only if "first" can't also refer to the text of another option, like "First normal form"
function findByUniquePosition(text, options, language) {
    const word = getPositionWord(text, language);
    const exact = word === null ? null : findOnly(options, option => getTokens(option).join(" ") === word);
    if (exact !== null) {
        return exact;
    }
    const variants = [LAST_WORDS[language], ...ORDINALS[language]].find(words => words.includes(word)) || [];
    const index = findByPosition(text, options.length, language);
    const isAmbiguous = options.some((option, i) => i !== index && getTokens(option).some(token => variants.includes(token)));
    return isAmbiguous ? null : index;
}

// -------------------------------------------------------------------
// Public functions

/**
 * Interpret the intent as answer to a training question.
 * @returns {{answer: (boolean|number|null), isSkip: boolean, spoken: (string|null)}} answer is a boolean for
 * yes / no questions, the number of the option (1-based) for multiple choice questions and null if it does not
 * fit to the question. isSkip is true if the user doesn't know the answer.
 */
module.exports.parseAnswer = function parseAnswer(intent, questionType, possibleAnswers, language) {
    const candidates = getCandidates(intent, language);
    const spoken = candidates[0] || null;
    const isSkip = candidates.some(text => SKIP_PHRASES[language].includes(getPhrase(text, getFillerWords(language))));

    if (questionType === config.questionType.YES_NO) {
        // On screens, the two options are numbered: 1 is true, 2 is false
        const toBoolean = index => index === null ? null : index === 0;
        let answer = firstResult(candidates,
            text => parseBoolean(text, language),
            text => toBoolean(findByNumber(text, 2, language)),
            text => toBoolean(findByPosition(text, 2, language)));
        if (answer === null && intent.name === "TrueFalseAnswerIntent" && PRONOUNS[language].includes(getTokens(spoken || "").join(" "))) {
            answer = true;
        }
        return { answer, isSkip: isSkip && answer === null, spoken };
    }

    const isYesNoIntent = intent.name === "AMAZON.YesIntent" || intent.name === "AMAZON.NoIntent";
    let index = firstResult(candidates,
        text => findByNumber(text, possibleAnswers.length, language),
        text => findExactText(text, possibleAnswers, getFillerWords(language)));
    if (index === null && !isSkip && !isYesNoIntent) {
        index = candidates.some(text => findByPosition(text, possibleAnswers.length, language) !== null) ?
            firstResult(candidates, text => findByUniquePosition(text, possibleAnswers, language)) :
            firstResult(candidates, text => findPartialText(text, possibleAnswers, getFillerWords(language)));
    }
    return { answer: index === null ? null : index + 1, isSkip: isSkip && index === null, spoken };
};

/**
 * Interpret the intent as yes / no.
 * @param {boolean} isCertain - Whether to ignore answers like "maybe yes"
 * @returns {boolean|null} null if it's neither
 */
module.exports.parseYesNo = function parseYesNo(intent, language, isCertain = false) {
    const fillerWords = isCertain ? FILLER_WORDS[language] : getFillerWords(language);
    return firstResult(getCandidates(intent, language), text => parseBoolean(text, language, fillerWords));
};

/**
 * Interpret the intent as answer to the question whether to resume the last course or to start another one.
 * @returns {boolean|null} true to resume, false for another course, null if it's neither
 */
module.exports.parseResume = function parseResume(intent, language) {
    return firstResult(getCandidates(intent, language), text => {
        const word = getPositionWord(text, language);
        if (LAST_WORDS[language].includes(word)) {
            return true;
        }
        if (OTHER_WORDS[language].includes(word)) {
            return false;
        }
        const index = firstResult([text], () => findByNumber(text, 2, language), () => findByPosition(text, 2, language));
        return index === null ? null : index === 0;
    });
};

// Whether the user would like to have another course, without naming it
module.exports.isOtherCourse = function isOtherCourse(intent, language) {
    return getCandidates(intent, language).some(text => OTHER_WORDS[language].includes(getPositionWord(text, language)));
};

/**
 * Interpret the intent as choice of a course.
 * @param {boolean} isListKnown - Whether the user just heard the list of courses, and can refer to positions in it
 * @returns {{index: (number|null), spoken: (string|null)}} index of the course (0-based), null if it was not found
 */
module.exports.parseCourse = function parseCourse(intent, courseNames, isListKnown, language) {
    const candidates = getCandidates(intent, language);
    const fillerWords = [...getFillerWords(language), ...POSITION_FILLER_WORDS[language]];
    let index = firstResult(candidates, text => findExactText(text, courseNames, fillerWords));
    if (index === null && isListKnown) {
        index = firstResult(candidates,
            text => findByNumber(text, courseNames.length, language),
            text => findByPosition(text, courseNames.length, language));
    }
    if (index === null) {
        index = firstResult(candidates, text => findPartialText(text, courseNames, fillerWords));
    }
    return { index, spoken: candidates[0] || null };
};
