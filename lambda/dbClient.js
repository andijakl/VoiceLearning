"use strict";
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient } = require("@aws-sdk/lib-dynamodb");
const config = require("./config.js");

// Alexa gives up on the skill after around 8 seconds. All database requests for one user request have to be
// done within this time, so that there is still time for a spoken response.
const REQUEST_TIME_LIMIT = 6000;
// Time limit for a single database request that is not necessary to continue the conversation
const OPTIONAL_TIME_LIMIT = 1000;

let documentClient = null;
let requestSignal = null;

// Shared by all tables, so that connections are re-used between requests.
module.exports.getDocumentClient = function getDocumentClient() {
    if (documentClient === null) {
        const client = new DynamoDBClient({
            region: config.awsRegion,
            maxAttempts: 2,
            requestHandler: { connectionTimeout: 1000, requestTimeout: 2000, throwOnRequestTimeout: true }
        });
        documentClient = DynamoDBDocumentClient.from(client, {
            marshallOptions: { removeUndefinedValues: true }
        });
    }
    return documentClient;
};

// Call at the start of each user request. A Lambda instance only handles one request at a time.
module.exports.startTimeLimit = function startTimeLimit() {
    requestSignal = AbortSignal.timeout(REQUEST_TIME_LIMIT);
};

// Options for sending database requests, which make sure that the time limit is respected
module.exports.getSendOptions = function getSendOptions(isOptional = false) {
    const signals = [requestSignal, isOptional ? AbortSignal.timeout(OPTIONAL_TIME_LIMIT) : null].filter(signal => signal !== null);
    return { abortSignal: AbortSignal.any(signals) };
};
