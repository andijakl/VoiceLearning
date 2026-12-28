/**
 * Copyright 2020 Amazon.com, Inc. and its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: LicenseRef-.amazon.com.-AmznSL-1.0
 * 
 * Licensed under the Amazon Software License (the "License").
 * You may not use this file except in compliance with the License.
 * A copy of the License is located at
 * 
 * http://aws.amazon.com/asl/
 * 
 * or in the "license" file accompanying this file. This file is distributed
 * on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
 * express or implied. See the License for the specific language governing
 * permissions and limitations under the License.
**/

const Alexa = require("ask-sdk-core");
/**
 * Helper method to find if a request is for a certain apiName. 
 */
module.exports.isApiRequest = (handlerInput, apiName) => {
    try {
        return Alexa.getRequestType(handlerInput.requestEnvelope) === "Dialog.API.Invoked"
            && handlerInput.requestEnvelope.request.apiRequest.name === apiName;
    } catch (e) {
        console.log("Error occurred: ", e);
        return false;
    }
};

/**
 * Helper method to get API request entity from the request envelope.
 */
module.exports.getApiArguments = (handlerInput) => {
    try {
        return handlerInput.requestEnvelope.request.apiRequest.arguments;
    } catch (e) {
        console.log("Error occurred: ", e);
        return false;
    }
};

/**
 * Helper method to get API resolved entity from the request envelope.
 */
module.exports.getApiSlots = (handlerInput) => {
    try {
        return handlerInput.requestEnvelope.request.apiRequest.slots;
    } catch (e) {
        console.log("Error occurred: ", e);
        return false;
    }
};

module.exports.isAplSupported = function isAplSupported(handlerInput) {
    const supportedInterfaces = Alexa.getSupportedInterfaces(handlerInput.requestEnvelope);
    return Boolean(supportedInterfaces && supportedInterfaces["Alexa.Presentation.APL"]);
};

module.exports.addAplIfSupported = function addAplIfSupported(handlerInput, token, document, data = {}) {
    if (module.exports.isAplSupported(handlerInput)) {
        handlerInput.responseBuilder
            .addDirective({
                "type": "Alexa.Presentation.APL.RenderDocument",
                "token": token,
                "document": document,
                "datasources": data
            });
    }
};

module.exports.getAplADirective = function getAplADirective(token, document, data = {}) {
    return {
        "type": "Alexa.Presentation.APLA.RenderDocument",
        "token": token,
        "document": document,
        "datasources": data
    };
};

module.exports.capitalizeFirstLetter = function capitalizeFirstLetter(string) {
    return string.charAt(0).toUpperCase() + string.slice(1);
};

// SSML elements that can be used in texts, with the condition their attributes have to fulfill.
// Some of them also exist in HTML. In questions about web technologies, these can be part of the content.
// The condition is chosen so that typical HTML, like <sub> without alias, is not treated as SSML.
const hasAttribute = name => attributes => attributes.includes(` ${name}=`);
const hasNoAttributes = attributes => attributes.trim() === "";
const SSML_ELEMENTS = {
    "say-as": hasAttribute("interpret-as"),
    "lang": hasAttribute("xml:lang"),
    "voice": hasAttribute("name"),
    "phoneme": hasAttribute("ph"),
    "prosody": () => true,
    "emphasis": () => true,
    "sub": hasAttribute("alias"),
    "w": hasAttribute("role"),
    "p": hasNoAttributes,
    "s": hasNoAttributes
};
// Elements without content
const SSML_EMPTY_ELEMENTS = {
    "break": () => true,
    "audio": attributes => /\ssrc=["'](?:soundbank|https):\/\//.test(attributes)
};
// Groups: slash of end tags, name, attributes, slash of empty elements
const TAG = /<(\/?)([a-z][a-z:-]*)((?:\s+[\w:-]+=(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g;

function escapeAmpersands(text) {
    return text.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/gi, "&amp;");
}

function escapeXml(text) {
    return escapeAmpersands(text).replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function isSsmlElement(name, attributes, isEmpty) {
    if (/^(?:amazon|alexa):/.test(name)) {
        return true;
    }
    const elements = isEmpty ? SSML_EMPTY_ELEMENTS : SSML_ELEMENTS;
    return Object.prototype.hasOwnProperty.call(elements, name) && elements[name](attributes);
}

// Find all tags that belong to complete and correctly nested SSML elements
function findSsmlTags(text) {
    const ssmlTags = [];
    const openTags = [];
    for (const match of text.matchAll(TAG)) {
        const [tag, endSlash, name, attributes, emptySlash] = match;
        const position = { start: match.index, end: match.index + tag.length };
        if (endSlash) {
            const openIndex = openTags.findLastIndex(openTag => openTag.name === name);
            if (openIndex >= 0) {
                ssmlTags.push(openTags[openIndex].position, position);
                // Tags in between have not been closed, so they are not complete
                openTags.length = openIndex;
            }
        } else if (isSsmlElement(name, attributes, emptySlash !== "")) {
            if (emptySlash) {
                ssmlTags.push(position);
            } else {
                openTags.push({ name, position });
            }
        }
    }
    return ssmlTags.sort((a, b) => a.start - b.start);
}

function convertText(text, convertContent, convertTag) {
    let result = "";
    let end = 0;
    for (const tag of findSsmlTags(text)) {
        result += convertContent(text.slice(end, tag.start)) + convertTag(text.slice(tag.start, tag.end));
        end = tag.end;
    }
    return result + convertContent(text.slice(end));
}

/**
 * Convert text to valid SSML. Texts come from the database and from what users say, so they can contain
 * characters like & or < that would otherwise make the whole response invalid and end the session.
 * Complete SSML elements are kept. To talk about a complete element like <p>text</p>, write &lt;p&gt;.
 */
module.exports.toSpeech = function toSpeech(text) {
    return convertText(text, escapeXml, escapeAmpersands);
};

// Text for the screen: without SSML, and escaped as APL would otherwise interpret tags like <b>
module.exports.toDisplayText = function toDisplayText(text) {
    return convertText(text, escapeXml, () => "");
};

// Text without SSML and escaped characters
module.exports.toPlainText = function toPlainText(text) {
    return convertText(text, content => content, () => "")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
};
