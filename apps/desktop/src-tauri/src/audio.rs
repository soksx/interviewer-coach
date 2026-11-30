//! Audio capture for the two sides of the call.
//!
//! - `system`: loopback of the default output device (what the interviewer says).
//! - `mic`: the default input device (what the candidate says).
//!
//! Both are downmixed to mono, resampled to 16 kHz and streamed to the webview as raw
//! 16-bit PCM in ~40 ms chunks, which is what streaming speech-to-text APIs expect.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use tauri::ipc::{Channel, InvokeResponseBody};

pub const TARGET_RATE: u32 = 16_000;
const CHUNK_SAMPLES: usize = 640; // 40 ms at 16 kHz

#[derive(Default)]
pub struct AudioState {
    running: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// Mono downmix + linear resampler + chunker, fed from the audio callback.
struct Pipeline<S: FnMut(Vec<u8>)> {
    channels: usize,
    step: f64,
    pos: f64,
    prev: f32,
    out: Vec<u8>,
    sink: S,
}

impl<S: FnMut(Vec<u8>)> Pipeline<S> {
    fn new(channels: usize, source_rate: u32, sink: S) -> Self {
        Self {
            channels: channels.max(1),
            step: source_rate as f64 / TARGET_RATE as f64,
            pos: 0.0,
            prev: 0.0,
            out: Vec::with_capacity(CHUNK_SAMPLES * 2),
            sink,
        }
    }

    fn push(&mut self, frames: impl Iterator<Item = f32>) {
        for sample in frames {
            // `pos` is the position of the next output sample, measured from `prev`.
            while self.pos < 1.0 {
                let v = self.prev + (sample - self.prev) * self.pos as f32;
                let pcm = (v.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
                self.out.extend_from_slice(&pcm.to_le_bytes());
                self.pos += self.step;
                if self.out.len() >= CHUNK_SAMPLES * 2 {
                    let chunk = std::mem::replace(&mut self.out, Vec::with_capacity(CHUNK_SAMPLES * 2));
                    (self.sink)(chunk);
                }
            }
            self.pos -= 1.0;
            self.prev = sample;
        }
    }

    fn push_f32(&mut self, data: &[f32]) {
        let ch = self.channels;
        let mono: Vec<f32> = data.chunks(ch).map(|f| f.iter().sum::<f32>() / ch as f32).collect();
        self.push(mono.into_iter());
    }

    fn push_i16(&mut self, data: &[i16]) {
        let ch = self.channels;
        let mono: Vec<f32> = data
            .chunks(ch)
            .map(|f| f.iter().map(|s| *s as f32 / i16::MAX as f32).sum::<f32>() / ch as f32)
            .collect();
        self.push(mono.into_iter());
    }
}

fn build_stream(source: &str, sink: impl FnMut(Vec<u8>) + Send + 'static) -> Result<cpal::Stream, String> {
    let host = cpal::default_host();
    // Opening an *output* device for input is how WASAPI exposes loopback capture.
    let (device, config) = if source == "system" {
        let device = host.default_output_device().ok_or("No default output device")?;
        let config = device.default_output_config().map_err(|e| e.to_string())?;
        (device, config)
    } else {
        let device = host.default_input_device().ok_or("No microphone found")?;
        let config = device.default_input_config().map_err(|e| e.to_string())?;
        (device, config)
    };

    let format = config.sample_format();
    let stream_config: cpal::StreamConfig = config.into();
    let mut pipeline = Pipeline::new(stream_config.channels as usize, stream_config.sample_rate, sink);
    let on_error = |err| eprintln!("audio stream error: {err}");

    let stream = match format {
        cpal::SampleFormat::F32 => {
            device.build_input_stream(stream_config, move |data: &[f32], _: &_| pipeline.push_f32(data), on_error, None)
        }
        cpal::SampleFormat::I16 => {
            device.build_input_stream(stream_config, move |data: &[i16], _: &_| pipeline.push_i16(data), on_error, None)
        }
        other => return Err(format!("Unsupported sample format: {other:?}")),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok(stream)
}

/// Starts capturing `source` ("system" or "mic") and streams PCM chunks into `on_audio`.
#[tauri::command]
pub fn start_audio(
    state: tauri::State<'_, AudioState>,
    source: String,
    on_audio: Channel<InvokeResponseBody>,
) -> Result<u32, String> {
    stop_audio(state.clone(), source.clone());
    let stop = Arc::new(AtomicBool::new(false));
    state.running.lock().unwrap().insert(source.clone(), stop.clone());

    // cpal streams are not Send, so each one lives on its own thread until stopped.
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let sink = move |chunk: Vec<u8>| {
        let _ = on_audio.send(InvokeResponseBody::Raw(chunk));
    };
    std::thread::spawn(move || match build_stream(&source, sink) {
        Ok(stream) => {
            let _ = ready_tx.send(Ok(()));
            while !stop.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            drop(stream);
        }
        Err(e) => {
            let _ = ready_tx.send(Err(e));
        }
    });
    ready_rx.recv().map_err(|e| e.to_string())??;
    Ok(TARGET_RATE)
}

#[tauri::command]
pub fn stop_audio(state: tauri::State<'_, AudioState>, source: String) {
    if let Some(flag) = state.running.lock().unwrap().remove(&source) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn resamples_48k_stereo_to_16k_mono_chunks() {
        let mut chunks: Vec<Vec<u8>> = Vec::new();
        {
            let mut p = Pipeline::new(2, 48_000, |c| chunks.push(c));
            // One second of a constant 0.5 signal on both channels.
            p.push_f32(&vec![0.5f32; 48_000 * 2]);
        }
        assert!(chunks.iter().all(|c| c.len() == CHUNK_SAMPLES * 2));
        // 16000 samples make exactly 25 chunks of 640 samples.
        assert_eq!(chunks.iter().map(Vec::len).sum::<usize>(), 16_000 * 2);
        let last = chunks.last().unwrap();
        let sample = i16::from_le_bytes([last[0], last[1]]);
        assert!((sample as f32 / i16::MAX as f32 - 0.5).abs() < 0.01);
    }

    /// Needs real audio devices: `cargo test -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn captures_from_real_devices() {
        for source in ["mic", "system"] {
            let bytes = Arc::new(AtomicUsize::new(0));
            let counter = bytes.clone();
            match build_stream(source, move |c| {
                counter.fetch_add(c.len(), Ordering::Relaxed);
            }) {
                Ok(stream) => {
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    drop(stream);
                    println!("{source}: {} bytes of 16 kHz PCM in 2 s", bytes.load(Ordering::Relaxed));
                }
                Err(e) => println!("{source}: could not open ({e})"),
            }
        }
    }
}
