// Tests use only built-in modules and doubles. Running node --test never creates a session.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { issueSession } from "./credentials.mjs";
import { connectProvider } from "./adapters.mjs";

test("credential broker keeps private keys on server and restricts LiveKit grants", async () => {
  const env = {
    OPENAI_API_KEY: "private",
    LIVEKIT_API_KEY: "key",
    LIVEKIT_API_SECRET: "private",
    LIVEKIT_URL: "wss://lk.example",
    LIVEKIT_ROOM: "testing",
    VAPI_PUBLIC_KEY: "publishable",
    VAPI_ASSISTANT_ID: "asst",
    RETELL_AGENT_ID: "bot",
    RETELL_API_KEY: "private",
    ELEVENLABS_AGENT_ID: "one",
    ELEVENLABS_API_KEY: "private",
  };
  let grant;
  class Token {
    constructor(key, secret, opts) {
      assert.equal(secret, "private");
      assert.equal(opts.ttl, "5m");
    }
    addGrant(value) {
      grant = value;
    }
    async toJwt() {
      return "room-token";
    }
  }
  const request = async (url, options) => {
    assert.equal(options.redirect, "error");
    if (String(url).includes("elevenlabs")) {
      assert.equal(options.headers["xi-api-key"], "private");
      return Response.json({ signed_url: "wss://example.test/signed" });
    }
    assert.equal(options.headers.Authorization, "Bearer private");
    if (url.endsWith("/v3/create-web-call")) {
      assert.equal(JSON.parse(options.body).agent_id, "bot");
      return Response.json({
        call_id: "c",
        access_token: "access",
        transport: "gateway",
        unrelated: "private",
      });
    }
    assert.ok(url.endsWith("/client_secrets"));
    assert.equal(JSON.parse(options.body).session.type, "realtime");
    return Response.json({ value: "ephemeral" });
  };
  const sessions = await Promise.all(
    ["openai", "livekit", "retell", "vapi", "elevenlabs"].map((name) =>
      issueSession(name, env, Token, request),
    ),
  );
  assert.ok(!JSON.stringify(sessions).includes("private"));
  assert.equal(sessions[0].token, "ephemeral");
  assert.equal(sessions[1].token, "room-token");
  assert.equal(grant.room, "testing");
  assert.equal(grant.canPublishData, false);
  assert.equal(sessions[2].accessToken, "access");
  assert.equal(sessions[3].publicKey, "publishable");
  assert.equal(sessions[4].signedUrl, "wss://example.test/signed");
  await assert.rejects(
    issueSession("openai", {}, Token, request),
    /Configure OPENAI_API_KEY/,
  );
  await assert.rejects(
    issueSession(
      "openai",
      env,
      Token,
      async () => new Response("sensitive", { status: 403 }),
    ),
    /^Error: Provider HTTP 403$/,
  );
});

function recorder() {
  const controller = new AbortController();
  const events = [];
  return {
    events,
    start: (name, session, sdk) =>
      connectProvider(
        name,
        session,
        (...args) => events.push(args),
        controller.signal,
        sdk,
      ),
    stop: async () => {
      controller.abort();
      await Promise.resolve();
    },
  };
}
test("OpenAI negotiates SDP with a session grant and tears down capture", async () => {
  const { start, stop, events } = recorder();
  let closed = false,
    stopped = false;
  const channel = {};
  class Peer {
    createDataChannel(name) {
      assert.equal(name, "oai-events");
      return channel;
    }
    addTrack() {}
    createOffer() {
      return { sdp: "offer" };
    }
    setLocalDescription() {}
    setRemoteDescription(answer) {
      assert.equal(answer.sdp, "answer");
      this.connectionState = "connected";
      this.onconnectionstatechange();
    }
    close() {
      closed = true;
    }
  }
  const platform = {
    RTCPeerConnection: Peer,
    Audio: class {
      pause() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => (stopped = true) }],
          getAudioTracks: () => [{}],
        }),
      },
    },
    fetch: async (url, options) => {
      assert.equal(url, "https://api.openai.com/v1/realtime/calls");
      assert.equal(options.headers.Authorization, "Bearer grant");
      assert.equal(options.body, "offer");
      return new Response("answer");
    },
  };
  await start("openai", { token: "grant" }, { platform });
  for (const type of [
    "input_audio_buffer.speech_started",
    "input_audio_buffer.speech_stopped",
    "output_audio_buffer.started",
    "response.output_audio_transcript.done",
  ])
    channel.onmessage({ data: JSON.stringify({ type, transcript: "hi" }) });
  assert.deepEqual(events, [
    ["live"],
    ["user", true],
    ["user", false],
    ["agent", true],
    ["reply", "hi"],
  ]);
  await stop();
  assert.ok(closed && stopped);
});
test("LiveKit publishes mic and identifies agent, user and transcript events", async () => {
  const { start, stop, events } = recorder();
  let room,
    enabled = false,
    disconnected = false;
  class Room extends EventEmitter {
    constructor() {
      super();
      room = this;
    }
    localParticipant = { setMicrophoneEnabled: (on) => (enabled = on) };
    connect(url, token) {
      assert.equal(url, "wss://room");
      assert.equal(token, "grant");
    }
    disconnect() {
      disconnected = true;
    }
  }
  const RoomEvent = Object.fromEntries(
    [
      "Disconnected",
      "Reconnecting",
      "TrackSubscribed",
      "TrackUnsubscribed",
      "ActiveSpeakersChanged",
      "TranscriptionReceived",
    ].map((n) => [n, n]),
  );
  await start(
    "livekit",
    { url: "wss://room", token: "grant" },
    { Room, RoomEvent },
  );
  room.emit("ActiveSpeakersChanged", [{ isLocal: true }]);
  room.emit("TranscriptionReceived", [{ final: true, text: "Hello" }], {
    isLocal: true,
  });
  room.emit("Reconnecting");
  assert.deepEqual(events, [
    ["live"],
    ["user", true],
    ["agent", false],
    ["transcript", "Hello"],
    ["dropout"],
  ]);
  await stop();
  assert.ok(enabled && disconnected);
});
test("Vapi forwards final transcripts only and stops the call", async () => {
  const { start, stop, events } = recorder();
  let stopped = false;
  class Vapi extends EventEmitter {
    constructor(key) {
      super();
      assert.equal(key, "public");
    }
    start(id) {
      assert.equal(id, "a");
      this.emit("call-start");
      for (const transcriptType of ["partial", "final"])
        this.emit("message", {
          type: "transcript",
          role: "user",
          transcriptType,
          transcript: "Hello",
        });
    }
    stop() {
      stopped = true;
    }
  }
  await start("vapi", { publicKey: "public", assistantId: "a" }, { Vapi });
  await stop();
  assert.deepEqual(events, [["live"], ["transcript", "Hello"]]);
  assert.ok(stopped);
});
test("Retell joins the server-created gateway call and releases the client", async () => {
  const { start, stop, events } = recorder();
  let stopped = false;
  class RetellWebClient extends EventEmitter {
    startCall(config) {
      assert.equal(config.callId, "c");
      this.emit("call_started");
    }
    stopCall() {
      stopped = true;
      this.emit("call_ended");
    }
  }
  await start("retell", { callId: "c" }, { RetellWebClient });
  await stop();
  assert.deepEqual(events, [["live"]]); // late messages after Stop are ignored
  assert.ok(stopped);
});
test("ElevenLabs forwards VAD, agent mode and transcript events and ends session", async () => {
  const { start, stop, events } = recorder();
  let stopped = false;
  const Conversation = {
    startSession: async (opts) => {
      assert.equal(opts.signedUrl, "wss://test");
      opts.onConnect();
      opts.onVadScore({ vadScore: 0.9 });
      opts.onMessage({ source: "user", message: "Hi" });
      opts.onModeChange({ mode: "speaking" });
      return { endSession: () => (stopped = true) };
    },
  };
  await start("elevenlabs", { signedUrl: "wss://test" }, { Conversation });
  await stop();
  assert.deepEqual(events, [
    ["live"],
    ["user", true],
    ["transcript", "Hi"],
    ["agent", true],
  ]);
  assert.ok(stopped);
});
