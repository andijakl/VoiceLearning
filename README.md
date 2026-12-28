# Voice Learning

Helps you learn and remember important concepts from your lectures / trainings.

Do you have difficulties learning for your exams - especially now with remote learning and even more time in front of your computer? Voice Learning helps you repeat the most important topics of your courses. Not by sitting in front of your computer or reading books, but just by talking.

The Voice Learning skill will ask you key questions and concepts, either as yes/no questions or multiple choice questions. After your answer, the skill will tell you if you were right. Voice Learning also keeps track of your progress and prioritizes questions you got wrong so that you can repeat them until you remember the right answer!

The skill was specifically developed for the University of Applied Sciences in St. Pölten, Austria. It contains questions for several of our courses. However, its code is completely open source - so it's easy for other universities or companies to adapt it to their own needs and feed in their own content!

## Alexa Skill Download

The current beta version of the skill is online and can be installed on any Alexa-compatible device:

* [Voice Learning at Amazon.de](https://www.amazon.de/Voice-Learning-FH-St-Pölten/dp/B08GFPC1VB) (German)
* [Voice Learning at Amazon.com](https://www.amazon.com/Voice-Learning-St-Pölten-UAS/dp/B08GFPC1VB) (English)


## Setup instructions

Requirements: the [ASK CLI](https://developer.amazon.com/en-US/docs/alexa/smapi/ask-cli-intro.html) and Node.js 22 or newer.

* **Lambda runtime:** use `nodejs24.x` (or `nodejs22.x`), configured as `runtime` in `ask-resources.json`.
* **Tests:** run `npm test` in the `lambda` directory. It simulates conversations based on the interaction models, without accessing AWS.
* **Deployment:** the code and the interaction models belong together. `deploy-code.bat` only updates the Lambda function; use `ask deploy` to also update the interaction models.
* **Local debugging:** use `debugHandler` as `--handlerName` for the Alexa Skills Kit debugger in Visual Studio Code.
* **Finding out why users leave:** the Lambda logs in CloudWatch contain `Session ended` with the reason and the state of the conversation, as well as `Not understood` for intents that did not fit.

## Related Information

Released under the MIT License - see the LICENSE file for details.

Developed by Andreas Jakl, Professor at the St. Pölten University of Applied Sciences, Austria.

* <https://www.fhstp.ac.at/>
* <https://www.andreasjakl.com/>
* <https://twitter.com/andijakl>

The project is supported by [DIH-OST (Digital Innovation Hub)](https://dih-ost.at/product/alexa-skill-zur-unterstuetzung-von-online-schulungen/), ecoplus, FFG and the Federal Ministry Republic of Austria for Digital and Economic Affairs.
