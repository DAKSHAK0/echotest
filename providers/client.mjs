import { Conversation } from "@elevenlabs/client";
import VapiSDK from "@vapi-ai/web";
import { Room, RoomEvent } from "livekit-client";
import { RetellWebClient } from "retell-client-js-sdk";
import { connectProvider } from "./adapters.mjs";
globalThis.echoVoice = {
  async start(name, emit, signal) {
    const response = await fetch("/session/" + name, {
      method: "POST",
      headers: { "X-EchoTest": "voice" },
      redirect: "error",
      signal,
    });
    if (!response.ok)
      throw Error((await response.text()) || "Could not issue session.");
    const session = await response.json();
    signal.throwIfAborted();
    await connectProvider(name, session, emit, signal, {
      Conversation,
      Vapi: VapiSDK.default || VapiSDK,
      Room,
      RoomEvent,
      RetellWebClient,
      platform: window,
    });
  },
};
