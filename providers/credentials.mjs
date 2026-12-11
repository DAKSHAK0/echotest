// Only this loopback service reads private credentials. Never serialize env or provider errors.
function requireValue(env, key) {
  const value = env[key]?.trim();
  if (!value) throw Error("Configure " + key);
  return value;
}
export async function issueSession(
  provider,
  env,
  AccessToken,
  request = fetch,
) {
  const setting = (key) => requireValue(env, key);
  const post = async (url, key, body) => {
    const response = await request(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + setting(key),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (!response.ok) throw Error("Provider HTTP " + response.status);
    return response.json();
  };
  switch (provider) {
    case "openai": {
      const { value } = await post(
        "https://api.openai.com/v1/realtime/client_secrets",
        "OPENAI_API_KEY",
        {
          expires_after: { anchor: "created_at", seconds: 60 },
          session: {
            type: "realtime",
            model: env.OPENAI_REALTIME_MODEL || "gpt-realtime",
            audio: {
              input: {
                transcription: { model: "gpt-4o-mini-transcribe" },
                turn_detection: {
                  type: "server_vad",
                  interrupt_response: true,
                  create_response: true,
                },
              },
            },
          },
        },
      );
      if (!value) throw Error("No client secret");
      return { token: value };
    }
    case "livekit": {
      const url = setting("LIVEKIT_URL");
      if (new URL(url).protocol !== "wss:")
        throw Error("Configure LIVEKIT_URL as wss://");
      const access = new AccessToken(
        setting("LIVEKIT_API_KEY"),
        setting("LIVEKIT_API_SECRET"),
        { identity: "echotest-" + crypto.randomUUID(), ttl: "5m" },
      );
      access.addGrant({
        roomJoin: true,
        room: setting("LIVEKIT_ROOM"),
        canPublish: true,
        canSubscribe: true,
        canPublishData: false,
      });
      return { url, token: await access.toJwt() };
    }
    case "elevenlabs": {
      const url = new URL(
        "https://api.elevenlabs.io/v1/convai/conversation/get-signed-url",
      );
      url.searchParams.set("agent_id", setting("ELEVENLABS_AGENT_ID"));
      const response = await request(url, {
        headers: { "xi-api-key": setting("ELEVENLABS_API_KEY") },
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      });
      if (!response.ok) throw Error("Provider HTTP " + response.status);
      const { signed_url } = await response.json();
      if (new URL(signed_url).protocol !== "wss:")
        throw Error("Invalid signed URL");
      return { signedUrl: signed_url };
    }
    case "vapi":
      return {
        publicKey: setting("VAPI_PUBLIC_KEY"),
        assistantId: setting("VAPI_ASSISTANT_ID"),
      };
    case "retell": {
      const { call_id, access_token, transport, ice_servers } = await post(
        "https://api.retellai.com/v3/create-web-call",
        "RETELL_API_KEY",
        { agent_id: setting("RETELL_AGENT_ID") },
      );
      if (!call_id || !access_token || transport !== "gateway")
        throw Error("Expected Retell gateway");
      return {
        callId: call_id,
        accessToken: access_token,
        transport,
        iceServers: ice_servers,
      };
    }
    default:
      throw Error("Unknown provider");
  }
}
