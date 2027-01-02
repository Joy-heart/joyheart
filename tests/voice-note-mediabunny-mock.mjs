export const ALL_FORMATS = [];
export class BlobSource { constructor(blob) { this.blob = blob; } }
export class Input {
  constructor() {}
  async getAudioTracks() {
    return [{
      async computeDurationOrNull() { return 2; },
      async getFirstTimestamp() { return 0; },
    }];
  }
  async getVideoTracks() { return []; }
  async computeDuration() { throw new Error("container duration metadata is unavailable"); }
  dispose() {}
}
