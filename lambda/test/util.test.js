"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { toSpeech, toDisplayText, toPlainText } = require("../util.js");

test("complete speech markup is used for speech, and removed for the screen", () => {
    for (const [text, displayText] of [
        ["What is <sub alias=\"World Wide Web Consortium\">W3C</sub>?", "What is W3C?"],
        ["<p>First.</p><p>Second &amp; <s>third</s>.</p>", "First.Second &amp; third."],
        ["Wait <break time=\"1s\"/> now", "Wait  now"],
        ["Say <lang xml:lang=\"en-US\"><emphasis level='strong'>cache</emphasis></lang>", "Say cache"],
        ["<audio src=\"soundbank://soundlibrary/a/b_01\"/>Listen <w role=\"amazon:VB\">read</w>", "Listen read"],
        ["<amazon:effect name=\"whispered\">Psst</amazon:effect>", "Psst"]
    ]) {
        assert.equal(toSpeech(text), text);
        assert.equal(toDisplayText(text), displayText);
    }
    assert.equal(toSpeech("<audio src=\"https://example.com/a.mp3?b=1&c=2\"/>"), "<audio src=\"https://example.com/a.mp3?b=1&amp;c=2\"/>");
});

test("everything else is text", () => {
    for (const [text, speech] of [
        ["What does <p> do?", "What does &lt;p&gt; do?"],
        ["Is </p> needed after <p>?", "Is &lt;/p&gt; needed after &lt;p&gt;?"],
        ["<p class=\"a\">b</p>", "&lt;p class=\"a\"&gt;b&lt;/p&gt;"],
        ["<sub>2</sub> or <b>x</b>", "&lt;sub&gt;2&lt;/sub&gt; or &lt;b&gt;x&lt;/b&gt;"],
        ["<audio src=\"song.mp3\"></audio>", "&lt;audio src=\"song.mp3\"&gt;&lt;/audio&gt;"],
        ["<audio controls> & <break>", "&lt;audio controls&gt; &amp; &lt;break&gt;"],
        // Not nested correctly: only the outer pair is complete
        ["<p><s>a</p></s>", "<p>&lt;s&gt;a</p>&lt;/s&gt;"],
        ["<lang xml:lang=\"en-US\">open", "&lt;lang xml:lang=\"en-US\"&gt;open"],
        ["a < b && c > d", "a &lt; b &amp;&amp; c &gt; d"],
        ["&lt;p&gt;text&lt;/p&gt;", "&lt;p&gt;text&lt;/p&gt;"]
    ]) {
        assert.equal(toSpeech(text), speech);
        assert.doesNotMatch(toSpeech(text), /&(?!(amp|lt|gt);)/);
    }
});

test("plain text to compare it with what the user said", () => {
    assert.equal(toPlainText("The <sub alias=\"H T M L\">HTML</sub> tag &lt;p&gt; &amp; <b>"), "The HTML tag <p> & <b>");
});
