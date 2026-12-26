/** One audio or video link between two browsers. `polite` side answers; the other makes the offer. */
export class Link {
  pc: RTCPeerConnection; remote = new MediaStream(); local: MediaStream | null = null; send: (data: unknown) => void; private queue: RTCIceCandidateInit[] = []; private stops: (() => void)[] = [];
  constructor(stun: string[], send: (data: unknown) => void, onRemote: (s: MediaStream) => void) {
    this.send = send;
    this.pc = new RTCPeerConnection({ iceServers: stun.length ? [{ urls: stun }] : [] });
    this.pc.onicecandidate = (e) => e.candidate && send({ ice: e.candidate.toJSON() });
    this.pc.ontrack = (e) => { this.remote.addTrack(e.track); onRemote(this.remote); };
  }
  async media(video: boolean, label: string) {
    try { this.local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true }, video: video ? { width: 640, height: 480 } : false }); }
    catch { this.local = this.standIn(video, label); }
    this.local.getTracks().forEach((t) => this.pc.addTrack(t, this.local!));
    return this.local;
  }
  /** No camera or microphone, or permission refused: join anyway with silence and a name card. */
  private standIn(video: boolean, label: string) {
    const audio = new AudioContext(), out = audio.createMediaStreamDestination();
    this.stops.push(() => void audio.close());
    const s = new MediaStream(out.stream.getAudioTracks());
    if (video) {
      const c = Object.assign(document.createElement('canvas'), { width: 640, height: 480 }), g = c.getContext('2d')!;
      const draw = () => { g.fillStyle = '#26355e'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '600 120px "Anek Latin Variable", sans-serif'; g.fillText(label.split(' ').map((w) => w[0]).join('').slice(0, 2), 320, 250); g.font = '26px Mukta, sans-serif'; g.fillText('Camera is off', 320, 330); };
      draw(); const t = setInterval(draw, 500); this.stops.push(() => clearInterval(t));
      c.captureStream(4).getVideoTracks().forEach((x) => s.addTrack(x));
    }
    return s;
  }
  async offer() { await this.pc.setLocalDescription(await this.pc.createOffer()); this.send({ sdp: this.pc.localDescription }); }
  async receive(d: any) {
    if (d?.sdp) {
      await this.pc.setRemoteDescription(d.sdp);
      for (const c of this.queue.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
      if (d.sdp.type === 'offer') { await this.pc.setLocalDescription(await this.pc.createAnswer()); this.send({ sdp: this.pc.localDescription }); }
    } else if (d?.ice) { if (this.pc.remoteDescription) await this.pc.addIceCandidate(d.ice).catch(() => {}); else this.queue.push(d.ice); }
  }
  mute(on: boolean) { this.local?.getAudioTracks().forEach((t) => (t.enabled = !on)); }
  close() { this.local?.getTracks().forEach((t) => t.stop()); this.stops.forEach((s) => s()); this.pc.close(); }
}
