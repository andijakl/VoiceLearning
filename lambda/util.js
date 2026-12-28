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

// SSML tags that may be used in texts. Tags that also exist in HTML (like <p> or <audio>) are left out
// on purpose: in questions about web technologies, these are content and not markup.
const SSML_TAG = /<\/?(?:break|say-as|lang|voice|phoneme|prosody|emphasis|amazon:[a-z-]+|alexa:[a-z-]+)(?:\s[^<>]*)?\/?>/g;

function escapeXml(text) {
    return text.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Convert text to valid SSML. Texts come from the database and from what users say, so they can contain
 * characters like & or < that would otherwise make the whole response invalid and end the session.
 */
module.exports.toSpeech = function toSpeech(text) {
    const tags = text.match(SSML_TAG) || [];
    return text.split(SSML_TAG).map((part, i) => escapeXml(part) + (tags[i] || "")).join("");
};

// Text for the screen: without SSML, and escaped as APL would otherwise interpret tags like <b>
module.exports.toDisplayText = function toDisplayText(text) {
    return escapeXml(text.replace(SSML_TAG, ""));
};
