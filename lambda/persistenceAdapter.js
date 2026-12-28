"use strict";
const { GetCommand, PutCommand, DeleteCommand } = require("@aws-sdk/lib-dynamodb");
const { getUserId } = require("ask-sdk-core");
const { getDocumentClient, getSendOptions } = require("./dbClient.js");

/**
 * Stores the persistent attributes of a user in DynamoDB.
 * Replaces ask-sdk-dynamodb-persistence-adapter, which still depends on the AWS SDK v2 that is
 * no longer supported. Uses the same table layout, so existing user data stays valid.
 */
class PersistenceAdapter {
    constructor(tableName) {
        this.tableName = tableName;
    }

    async getAttributes(requestEnvelope) {
        const data = await getDocumentClient().send(new GetCommand({
            TableName: this.tableName,
            Key: { id: getUserId(requestEnvelope) },
            ConsistentRead: true
        }), getSendOptions());
        return (data.Item && data.Item.attributes) || {};
    }

    async saveAttributes(requestEnvelope, attributes) {
        await getDocumentClient().send(new PutCommand({
            TableName: this.tableName,
            Item: { id: getUserId(requestEnvelope), attributes }
        }), getSendOptions(true));
    }

    async deleteAttributes(requestEnvelope) {
        await getDocumentClient().send(new DeleteCommand({
            TableName: this.tableName,
            Key: { id: getUserId(requestEnvelope) }
        }), getSendOptions());
    }
}

module.exports = PersistenceAdapter;
