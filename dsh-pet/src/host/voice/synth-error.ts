/**
 * 语音合成失败的统一错误类型：上层据此回 `generate-error`，不区分上游细节。
 *
 * 各实现（edge / Windows 内置 / Azure）都抛它；路由只认 `SpeakFailure`，不认这里的 message。
 * @module dsh-pet/src/host/voice/synth-error
 */

/** 合成失败：上层据此回 `generate-error`，不区分上游细节。 */
export class VoiceSynthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoiceSynthError';
  }
}
