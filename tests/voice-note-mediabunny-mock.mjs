export const ALL_FORMATS = [];
export class BlobSource { constructor(blob) { this.blob = blob; } }
export class Input {
  constructor() {}
  async getAudioTracks() { return [{}]; }
  async getVideoTracks() { return []; }
  async computeDuration() { return 2; }
  dispose() {}
}
