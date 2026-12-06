"""Run Piper in a separate, local speech process."""
import base64
from io import BytesIO
import json
from pathlib import Path
import sys
import wave

sys.path.insert(0, str(Path(__file__).with_name('voice-runtime')))

import numpy as np
import onnxruntime
from piper.config import PiperConfig, SynthesisConfig
from piper.voice import PiperVoice


def synthesize(voice, settings, text):
    samples = []
    for chunk in voice.synthesize(text, syn_config=settings):
        samples.append(chunk.audio_float_array)
    if not samples:
        return None
    audio = np.concatenate(samples)
    rms = float(np.sqrt(np.mean(audio ** 2)))
    if rms <= 0 or not np.isfinite(rms):
        return None
    gain = min(0.11 / rms, 0.70 / float(np.max(np.abs(audio))))
    pcm = (audio * (gain * 32767)).astype('<i2')
    buffer = BytesIO()
    with wave.open(buffer, 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(voice.config.sample_rate)
        wav.writeframes(pcm.tobytes())
    return base64.b64encode(buffer.getvalue()).decode('ascii')


def main():
    model, config_file, speaker = sys.argv[1:]
    config = PiperConfig.from_dict(json.loads(Path(config_file).read_text(encoding='utf-8')))
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.add_session_config_entry('session.intra_op.allow_spinning', '0')
    session = onnxruntime.InferenceSession(model, sess_options=options, providers=['CPUExecutionProvider'])
    voice = PiperVoice(session=session, config=config)
    settings = SynthesisConfig(speaker_id=int(speaker) if speaker else None, normalize_audio=False)
    print(json.dumps({'ready': True}), flush=True)
    for line in sys.stdin:
        try:
            text = json.loads(line)['text']
            audio = synthesize(voice, settings, text) if 0 < len(text) <= 160 else None
        except (ValueError, TypeError, KeyError, RuntimeError):
            audio = None
        print(json.dumps({'audio': audio}), flush=True)


if __name__ == '__main__':
    main()
