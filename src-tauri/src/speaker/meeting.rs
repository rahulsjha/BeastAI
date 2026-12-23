// Live listening: the computer's audio (everyone in a call) as a steady stream of
// small 16 kHz chunks, and a transcription request that reuses its connection.
use crate::speaker::SpeakerInput;
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use futures_util::StreamExt;
use once_cell::sync::Lazy;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::task::JoinHandle;

const CHUNK_MS: usize = 80;

static TASK: Lazy<Mutex<Option<JoinHandle<()>>>> = Lazy::new(|| Mutex::new(None));
static HTTP: Lazy<reqwest::Client> = Lazy::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .pool_idle_timeout(Duration::from_secs(90))
        .build()
        .unwrap_or_default()
});

/// Averages down to 16 kHz and packs the samples as little-endian 16-bit.
fn downsample(input: &[f32], rate: u32) -> Vec<u8> {
    let ratio = rate as f64 / 16_000.0;
    let count = (input.len() as f64 / ratio) as usize;
    let mut out = Vec::with_capacity(count * 2);
    for i in 0..count {
        let from = (i as f64 * ratio) as usize;
        let to = (((i + 1) as f64 * ratio) as usize).clamp(from + 1, input.len());
        let mean = input[from..to].iter().sum::<f32>() / (to - from) as f32;
        out.extend_from_slice(&((mean.clamp(-1.0, 1.0) * i16::MAX as f32) as i16).to_le_bytes());
    }
    out
}

/// Starts sending the computer's audio as "meeting-audio" events (base64, 16-bit mono, 16 kHz).
#[tauri::command]
pub async fn start_meeting_audio(app: AppHandle) -> Result<(), String> {
    // Without this check the capture would silently fall back to the microphone.
    #[cfg(target_os = "macos")]
    tokio::task::spawn_blocking(super::sck::system_audio_available)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;

    stop_meeting_audio();
    let mut stream = SpeakerInput::new().map_err(|e| e.to_string())?.stream();
    let mut rate = stream.sample_rate();
    for _ in 0..50 {
        if rate != 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        rate = stream.sample_rate();
    }
    if rate == 0 {
        return Err("The computer's audio did not start".to_string());
    }

    let task = tokio::spawn(async move {
        let size = rate as usize * CHUNK_MS / 1000;
        let mut chunk = Vec::with_capacity(size);
        while let Some(sample) = stream.next().await {
            chunk.push(sample);
            if chunk.len() == size {
                let _ = app.emit("meeting-audio", B64.encode(downsample(&chunk, rate)));
                chunk.clear();
            }
        }
    });
    if let Ok(mut t) = TASK.lock() {
        *t = Some(task);
    }
    Ok(())
}

#[tauri::command]
pub fn stop_meeting_audio() {
    // Aborting drops the stream, which stops the capture.
    if let Some(task) = TASK.lock().ok().and_then(|mut t| t.take()) {
        task.abort();
    }
}

/// Sends a WAV clip to a speech model. The connection stays open between calls,
/// which saves the setup time on every phrase.
#[tauri::command]
pub async fn transcribe_fast(url: String, token: String, audio: String) -> Result<serde_json::Value, String> {
    let wav = B64.decode(audio).map_err(|e| e.to_string())?;
    let res = HTTP
        .post(&url)
        .bearer_auth(token)
        .header("Content-Type", "audio/wav")
        .body(wav)
        .send()
        .await
        .map_err(|e| e.without_url().to_string())?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.without_url().to_string())?;
    if !status.is_success() {
        return Err(format!("HTTP {}: {}", status.as_u16(), text.chars().take(200).collect::<String>()));
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}
