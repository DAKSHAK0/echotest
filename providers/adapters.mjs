// All inputs to this module are session grants, never server API keys.
export async function connectProvider(name, session, emit, signal, sdk) {
  const { Vapi, Room, RoomEvent, RetellWebClient, platform } = sdk;
  const send = (...args) => {
    if (!signal.aborted) emit(...args);
  };
  signal.throwIfAborted();
  const cleanup = (fn) =>
    signal.addEventListener(
      "abort",
      () => {
        Promise.resolve()
          .then(fn)
          .catch(() => {});
      },
      { once: true },
    );
  const end = () => send("ended");
  const fail = () => send("error");
  const live = () => send("live");
  switch (name) {
    case "openai": {
      const pc = new platform.RTCPeerConnection();
      const audio = new platform.Audio();
      cleanup(() => {
        pc.close();
        audio.pause();
        audio.srcObject = null;
      });
      pc.ontrack = ({ streams }) => {
        audio.srcObject = streams[0];
        audio.play().catch(fail);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") live();
        if (pc.connectionState === "failed") fail();
        if (pc.connectionState === "disconnected") send("dropout");
      };
      const data = pc.createDataChannel("oai-events");
      data.onclose = end;
      data.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        switch (msg.type) {
          case "input_audio_buffer.speech_started":
            send("user", true);
            break;
          case "input_audio_buffer.speech_stopped":
            send("user", false);
            break;
          case "output_audio_buffer.started":
            send("agent", true);
            break;
          case "output_audio_buffer.stopped":
          case "output_audio_buffer.cleared":
            send("agent", false);
            break;
          case "conversation.item.input_audio_transcription.completed":
            send("transcript", msg.transcript);
            break;
          case "response.output_audio_transcript.done":
            send("reply", msg.transcript);
            break;
          case "error":
            fail();
            break;
        }
      };
      const mic = await platform.navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      const release = () => mic.getTracks().forEach((track) => track.stop());
      if (signal.aborted) {
        release();
        return;
      }
      cleanup(release);
      pc.addTrack(mic.getAudioTracks()[0], mic);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const answer = await platform.fetch(
        "https://api.openai.com/v1/realtime/calls",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + session.token,
            "Content-Type": "application/sdp",
          },
          body: offer.sdp,
          redirect: "error",
          signal,
        },
      );
      if (!answer.ok) throw Error("Realtime negotiation failed.");
      await pc.setRemoteDescription({
        type: "answer",
        sdp: await answer.text(),
      });
      return;
    }
    case "livekit": {
      const room = new Room();
      const players = new Map();
      cleanup(async () => {
        for (const el of players.values()) el.remove();
        await room.disconnect();
      });
      room.on(RoomEvent.Disconnected, end);
      room.on(RoomEvent.Reconnecting, () => send("dropout"));
      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== "audio" || signal.aborted) return;
        const el = track.attach();
        players.set(track, el);
        platform.document.body.append(el);
        el.play().catch(fail);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        players.get(track)?.remove();
        players.delete(track);
      });
      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        send(
          "user",
          speakers.some((p) => p.isLocal),
        );
        send(
          "agent",
          speakers.some((p) => !p.isLocal),
        );
      });
      room.on(RoomEvent.TranscriptionReceived, (segments, participant) => {
        if (!participant) return;
        for (const part of segments)
          if (part.final)
            send(participant.isLocal ? "transcript" : "reply", part.text);
      });
      await room.connect(session.url, session.token);
      if (signal.aborted) return room.disconnect();
      await room.localParticipant.setMicrophoneEnabled(true);
      if (signal.aborted) return room.disconnect();
      live();
      return;
    }
    case "vapi": {
      const vapi = new Vapi(session.publicKey);
      cleanup(() => vapi.stop());
      vapi.on("error", fail);
      vapi.on("call-end", end);
      vapi.on("call-start", live);
      vapi.on("network-connection", ({ event }) => {
        if (["interrupted", "disconnected", "failed"].includes(event))
          send("dropout");
      });
      vapi.on("speech-start", () => send("agent", true));
      vapi.on("speech-end", () => send("agent", false));
      vapi.on("message", (m) => {
        if (m.type === "transcript" && m.transcriptType === "final")
          send(m.role === "user" ? "transcript" : "reply", m.transcript);
        if (m.type === "speech-update" && m.role === "user")
          send("user", m.status === "started");
      });
      await vapi.start(session.assistantId);
      if (signal.aborted) await vapi.stop();
      return;
    }
    case "elevenlabs": {
      const conversation = await sdk.Conversation.startSession({
        signedUrl: session.signedUrl,
        connectionType: "websocket",
        onConnect: live,
        onDisconnect: end,
        onError: fail,
        onModeChange: ({ mode }) => send("agent", mode === "speaking"),
        onVadScore: ({ vadScore }) => send("user", vadScore >= 0.5),
        onMessage: ({ role, source, message }) =>
          send((role || source) === "user" ? "transcript" : "reply", message),
      });
      if (signal.aborted) await conversation.endSession();
      else cleanup(() => conversation.endSession());
      return;
    }
    case "retell": {
      const client = new RetellWebClient();
      cleanup(() => client.stopCall());
      client.on("error", fail);
      client.on("call_started", live);
      client.on("call_ended", end);
      // Retell v3 gateway lacks turn boundaries. Report no synthetic speech metrics.
      await client.startCall(session);
      if (signal.aborted) client.stopCall();
      return;
    }
    default:
      throw Error("Unknown voice provider.");
  }
}
