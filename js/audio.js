/**
 * 背誦音檔管理引擎（js/audio.js）
 * - 上傳音檔至 Google Drive（經由 GAS API）
 * - 透過 GAS 安全讀取音檔並快取為本機 Blob（避免 iOS Safari / 跨域封鎖）
 * - 支援播放 1 次、5 次、10 次循環播放、語速調整、進度拖曳與暫停／停止
 */

window.ReciteAudio = (() => {
  const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB 上限（確保 GAS 穩定傳輸）
  const AUDIO_CACHE_NAME = 'recite-audio-cache-v1';
  const LOOP_PAUSE_MS = 700;

  const audioEl = new Audio();
  audioEl.preload = 'auto';

  const previewAudioEl = new Audio();
  previewAudioEl.preload = 'auto';

  const blobUrlCache = new Map(); // fileId -> objectURL
  let loopDelayTimer = null;
  let onStateChange = () => {};
  let onComplete = () => {};
  let onRecordChange = () => {};
  let onSpeechChange = () => {};

  // 瀏覽器內建即時朗讀狀態（免費備援，免 API Key）
  let speechLoopTimer = null;
  const speechState = {
    scheduleId: null,
    status: 'idle', // 'idle' | 'speaking'
    currentRound: 0,
    targetRounds: 1
  };

  function emitSpeechState() {
    onSpeechChange({ ...speechState });
  }

  function pickZhTwVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    return (
      voices.find((v) => /zh[-_]TW/i.test(v.lang)) ||
      voices.find((v) => /zh[-_]Hant/i.test(v.lang)) ||
      voices.find((v) => /^zh/i.test(v.lang)) ||
      null
    );
  }

  function stopSpeech() {
    if (speechLoopTimer) {
      clearTimeout(speechLoopTimer);
      speechLoopTimer = null;
    }
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    speechState.scheduleId = null;
    speechState.status = 'idle';
    speechState.currentRound = 0;
    emitSpeechState();
  }

  function speakTimes(scheduleId, rawText, repeatCount = 1) {
    if (!('speechSynthesis' in window)) {
      throw new Error('此瀏覽器不支援內建語音朗讀');
    }
    const cleanText = String(rawText || '').replace(/‧/g, '，').trim();
    if (!cleanText) throw new Error('沒有可朗讀的原文內容');

    stop();
    stopSpeech();

    speechState.scheduleId = scheduleId;
    speechState.status = 'speaking';
    speechState.targetRounds = Math.max(1, Number(repeatCount) || 1);
    speechState.currentRound = 1;
    emitSpeechState();

    const speakOneRound = () => {
      if (speechState.status !== 'speaking' || speechState.scheduleId !== scheduleId) return;
      const utt = new SpeechSynthesisUtterance(cleanText);
      utt.lang = 'zh-TW';
      utt.rate = Math.max(0.7, Math.min(1.4, state.speed || 1.0));
      const voice = pickZhTwVoice();
      if (voice) utt.voice = voice;

      utt.onend = () => {
        if (speechState.status !== 'speaking' || speechState.scheduleId !== scheduleId) return;
        if (speechState.currentRound < speechState.targetRounds) {
          speechState.currentRound += 1;
          emitSpeechState();
          speechLoopTimer = setTimeout(speakOneRound, 600);
        } else {
          const doneRounds = speechState.targetRounds;
          speechState.scheduleId = null;
          speechState.status = 'idle';
          speechState.currentRound = 0;
          emitSpeechState();
          onComplete({ scheduleId, targetRounds: doneRounds, isSpeech: true });
        }
      };

      utt.onerror = () => {
        stopSpeech();
      };

      window.speechSynthesis.speak(utt);
    };

    speakOneRound();
  }

  function getSpeechState() {
    return { ...speechState };
  }

  /**
   * 呼叫 GAS + Gemini TTS 產生音檔並直接存進 Google Drive 與本機快取
   */
  async function generateTtsAudio(scheduleId, rawText, labelHint = '') {
    const cleanText = String(rawText || '').trim();
    if (!cleanText) throw new Error('此進度沒有可朗讀的原文內容');

    const Store = window.ReciteStore;
    const settings = Store.getSettings();
    const gasUrl = (settings.gasUrl || '').trim();
    const secretStatus = Store.getCloudSecretsStatus ? Store.getCloudSecretsStatus() : {};
    if (!gasUrl) {
      throw new Error('尚未設定 Google Sheets 雲端同步網址，請先至「系統設定」完成設定');
    }
    if (!secretStatus.hasGeminiApiKey) {
      throw new Error('請先至「系統設定 → AI 語音產生音檔」儲存 Gemini API Key');
    }

    const sched = Store.getScheduleById(scheduleId);
    const prog = Store.getProgress(scheduleId);
    const prevFileId = prog.audio_file_id || '';
    const scheduleRow = sched
      ? {
          id: sched.id,
          book: sched.book,
          section: sched.section,
          target_date: sched.target_date,
          type: sched.type,
          content: sched.content || sched.summary || '',
          char_count: sched.char_count,
          target_reps: Store.getTargetReps(sched),
          total_reps: prog.total_reps,
          is_done: prog.is_done,
          is_weak: prog.is_weak,
          note: prog.note
        }
      : null;

    // 安全強化：Gemini API Key 與音檔資料夾皆由 GAS 後端 ScriptProperties 讀取，前端不傳送機密
    const res = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'generate_tts',
        token: (settings.apiToken || '').trim(),
        schedule_id: scheduleId,
        voice: settings.ttsVoice || 'Kore',
        model: settings.ttsModel || 'gemini-2.5-flash-preview-tts',
        label: labelHint || (sched ? `${sched.section}_${sched.date_label || ''}` : scheduleId),
        text: cleanText,
        schedule_row: scheduleRow
      })
    });
    if (!res.ok) throw new Error(`TTS 產生失敗（HTTP ${res.status}）`);
    const data = await res.json();
    if (!data || !data.ok || !data.file_id) {
      throw new Error((data && data.error) || 'Gemini TTS 產生失敗，請確認 GAS 已更新至 v2.5 並開啟外部連線權限');
    }

    // 直接快取 GAS 回傳的音檔內容，產生完即可立刻播放零等待
    if (data.base64) {
      const blob = base64ToBlob(data.base64, data.mime_type || 'audio/wav');
      await saveBlobToCache(data.file_id, blob);
    }
    Store.saveAudioInfo(scheduleId, data.file_id, data.file_name || `${scheduleId}_TTS.wav`);
    // 清理本機舊音檔快取，避免重複佔用瀏覽器空間
    if (prevFileId && prevFileId !== data.file_id) {
      await deleteBlobFromCache(prevFileId);
    }
    if (data.replaced_file_id && data.replaced_file_id !== prevFileId && data.replaced_file_id !== data.file_id) {
      await deleteBlobFromCache(data.replaced_file_id);
    }
    return data;
  }

  // 錄音器狀態
  let mediaRecorder = null;
  let mediaStream = null;
  let recordedChunks = [];
  let recordTimer = null;
  let recordDiscarded = false;
  let recordLabelHint = '';

  const recState = {
    scheduleId: null,
    status: 'idle', // 'idle' | 'recording' | 'preview'
    elapsedSec: 0,
    blob: null,
    filename: '',
    mimeType: '',
    previewUrl: null,
    previewPlaying: false
  };

  function emitRecState() {
    onRecordChange({
      scheduleId: recState.scheduleId,
      status: recState.status,
      elapsedSec: recState.elapsedSec,
      filename: recState.filename,
      hasRecording: Boolean(recState.blob),
      previewPlaying: recState.previewPlaying
    });
  }

  function stopMicStream() {
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => {
        try { t.stop(); } catch (_) {}
      });
      mediaStream = null;
    }
    if (recordTimer) {
      clearInterval(recordTimer);
      recordTimer = null;
    }
  }

  function clearPreviewAudio() {
    previewAudioEl.pause();
    previewAudioEl.removeAttribute('src');
    if (recState.previewUrl) {
      URL.revokeObjectURL(recState.previewUrl);
      recState.previewUrl = null;
    }
    recState.previewPlaying = false;
  }

  function pickSupportedMime() {
    if (typeof MediaRecorder === 'undefined') return { mime: '', ext: 'm4a' };
    const candidates = [
      { mime: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
      { mime: 'audio/mp4', ext: 'm4a' },
      { mime: 'audio/webm;codecs=opus', ext: 'webm' },
      { mime: 'audio/webm', ext: 'webm' },
      { mime: 'audio/ogg;codecs=opus', ext: 'ogg' }
    ];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c.mime)) return c;
      } catch (_) {}
    }
    return { mime: '', ext: 'm4a' };
  }

  async function startRecording(scheduleId, labelHint = '') {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('目前瀏覽器不支援麥克風錄音（請使用 HTTPS 網頁或 Chrome／Safari）');
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('此裝置瀏覽器不支援網頁錄音功能，請改用「上傳音檔」');
    }

    stop();
    discardRecording();

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
        throw new Error('未允許麥克風權限，請在瀏覽器設定中開啟此網站的麥克風權限');
      }
      throw new Error('無法開啟麥克風，請確認裝置已連接麥克風');
    }

    mediaStream = stream;
    recordedChunks = [];
    recordDiscarded = false;
    recordLabelHint = String(labelHint || scheduleId).replace(/[\\/:*?"<>|\s]+/g, '_');

    const picked = pickSupportedMime();
    try {
      mediaRecorder = picked.mime
        ? new MediaRecorder(stream, { mimeType: picked.mime })
        : new MediaRecorder(stream);
    } catch (_) {
      mediaRecorder = new MediaRecorder(stream);
    }

    const actualMime = mediaRecorder.mimeType || picked.mime || 'audio/mp4';
    const ext = actualMime.includes('webm') ? 'webm' : actualMime.includes('ogg') ? 'ogg' : 'm4a';

    recState.scheduleId = scheduleId;
    recState.status = 'recording';
    recState.elapsedSec = 0;
    recState.blob = null;
    recState.mimeType = actualMime;
    recState.filename = `${recordLabelHint}_錄音.${ext}`;
    emitRecState();

    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunks.push(ev.data);
      }
    };

    mediaRecorder.onstop = () => {
      stopMicStream();
      if (recordDiscarded || recordedChunks.length === 0) {
        recState.status = 'idle';
        recState.scheduleId = null;
        recState.blob = null;
        emitRecState();
        return;
      }
      const blob = new Blob(recordedChunks, { type: actualMime });
      recState.blob = blob;
      recState.previewUrl = URL.createObjectURL(blob);
      recState.status = 'preview';
      recState.previewPlaying = false;
      emitRecState();
    };

    mediaRecorder.start(500);
    recordTimer = setInterval(() => {
      recState.elapsedSec += 1;
      emitRecState();
      // 安全上限 10 分鐘（避免超過 GAS 15MB 傳輸上限）
      if (recState.elapsedSec >= 600) {
        stopRecording();
      }
    }, 1000);
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch (_) {
        stopMicStream();
      }
    } else {
      stopMicStream();
    }
  }

  function discardRecording() {
    recordDiscarded = true;
    clearPreviewAudio();
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try { mediaRecorder.stop(); } catch (_) {}
    }
    stopMicStream();
    mediaRecorder = null;
    recordedChunks = [];
    recState.scheduleId = null;
    recState.status = 'idle';
    recState.elapsedSec = 0;
    recState.blob = null;
    recState.filename = '';
    emitRecState();
  }

  function togglePreviewPlay() {
    if (recState.status !== 'preview' || !recState.previewUrl) return;
    if (recState.previewPlaying) {
      previewAudioEl.pause();
      recState.previewPlaying = false;
      emitRecState();
    } else {
      stop();
      if (previewAudioEl.src !== recState.previewUrl) {
        previewAudioEl.src = recState.previewUrl;
      }
      previewAudioEl.currentTime = 0;
      previewAudioEl.play()
        .then(() => {
          recState.previewPlaying = true;
          emitRecState();
        })
        .catch(() => {});
    }
  }

  previewAudioEl.addEventListener('ended', () => {
    recState.previewPlaying = false;
    emitRecState();
  });

  async function uploadRecordedAudio() {
    if (recState.status !== 'preview' || !recState.blob || !recState.scheduleId) {
      throw new Error('尚無可上傳的錄音');
    }
    clearPreviewAudio();
    const sid = recState.scheduleId;
    let fileObj;
    try {
      fileObj = new File([recState.blob], recState.filename, { type: recState.mimeType || 'audio/mp4' });
    } catch (_) {
      fileObj = recState.blob;
      fileObj.name = recState.filename;
    }
    const res = await uploadAudio(sid, fileObj);
    discardRecording();
    return res;
  }

  function getRecordState() {
    return {
      scheduleId: recState.scheduleId,
      status: recState.status,
      elapsedSec: recState.elapsedSec,
      filename: recState.filename,
      hasRecording: Boolean(recState.blob),
      previewPlaying: recState.previewPlaying
    };
  }

  const state = {
    scheduleId: null,
    fileId: null,
    status: 'idle', // 'idle' | 'loading' | 'playing' | 'paused'
    currentRound: 0,
    targetRounds: 1,
    autoCount: false,
    speed: 1.0,
    currentTime: 0,
    duration: 0
  };

  function emitState() {
    onStateChange({ ...state });
  }

  function clearLoopTimer() {
    if (loopDelayTimer) {
      clearTimeout(loopDelayTimer);
      loopDelayTimer = null;
    }
  }

  function base64ToBlob(base64, mimeType) {
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType || 'audio/mpeg' });
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('讀取本機音檔失敗'));
      reader.readAsDataURL(file);
    });
  }

  async function saveBlobToCache(fileId, blob) {
    const objectUrl = URL.createObjectURL(blob);
    const oldUrl = blobUrlCache.get(fileId);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    blobUrlCache.set(fileId, objectUrl);

    if ('caches' in window) {
      try {
        const cache = await caches.open(AUDIO_CACHE_NAME);
        await cache.put(
          `https://recite-audio.local/${encodeURIComponent(fileId)}`,
          new Response(blob, { headers: { 'Content-Type': blob.type || 'audio/mpeg' } })
        );
      } catch (_) {}
    }
    return objectUrl;
  }

  async function deleteBlobFromCache(fileId) {
    if (!fileId) return;
    if (state.fileId === fileId) {
      stop();
    }
    const oldUrl = blobUrlCache.get(fileId);
    if (oldUrl) {
      URL.revokeObjectURL(oldUrl);
      blobUrlCache.delete(fileId);
    }
    if ('caches' in window) {
      try {
        const cache = await caches.open(AUDIO_CACHE_NAME);
        await cache.delete(`https://recite-audio.local/${encodeURIComponent(fileId)}`);
      } catch (_) {}
    }
  }

  async function getCachedBlobUrl(fileId) {
    if (blobUrlCache.has(fileId)) {
      return blobUrlCache.get(fileId);
    }
    if ('caches' in window) {
      try {
        const cache = await caches.open(AUDIO_CACHE_NAME);
        const resp = await cache.match(`https://recite-audio.local/${encodeURIComponent(fileId)}`);
        if (resp) {
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          blobUrlCache.set(fileId, url);
          return url;
        }
      } catch (_) {}
    }
    return null;
  }

  async function fetchAudioBlobUrl(fileId) {
    const cached = await getCachedBlobUrl(fileId);
    if (cached) return cached;

    const Store = window.ReciteStore;
    const settings = Store.getSettings();
    const gasUrl = (settings.gasUrl || '').trim();
    if (!gasUrl) {
      throw new Error('請先至「系統設定」填入 Google Sheets 雲端同步網址');
    }

    // 安全強化：改用 POST 傳遞 token 與 file_id，不將 token 暴露於網址中
    const res = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'get_audio',
        token: (settings.apiToken || '').trim(),
        file_id: fileId
      })
    });
    if (!res.ok) throw new Error(`下載音檔失敗（HTTP ${res.status}）`);
    const data = await res.json();
    if (!data || !data.ok || !data.base64) {
      throw new Error((data && data.error) || '無法讀取雲端音檔，請確認 GAS 已升級至 v2.0 並授權 Google Drive');
    }

    const blob = base64ToBlob(data.base64, data.mime_type || 'audio/mpeg');
    return saveBlobToCache(fileId, blob);
  }

  async function uploadAudio(scheduleId, file) {
    if (!file) throw new Error('請選擇音檔');
    if (file.size > MAX_FILE_BYTES) {
      throw new Error('音檔大小超過 15 MB，建議改用 .m4a 或 .mp3 壓縮格式再上傳');
    }

    const Store = window.ReciteStore;
    const settings = Store.getSettings();
    const gasUrl = (settings.gasUrl || '').trim();
    if (!gasUrl) {
      throw new Error('尚未設定 Google Sheets 雲端同步網址，請先至「系統設定」完成設定');
    }

    const base64 = await fileToBase64(file);
    const sched = Store.getScheduleById(scheduleId);
    const prog = Store.getProgress(scheduleId);
    const prevFileId = prog.audio_file_id || '';
    const scheduleRow = sched
      ? {
          id: sched.id,
          book: sched.book,
          section: sched.section,
          target_date: sched.target_date,
          type: sched.type,
          content: sched.content || sched.summary || '',
          char_count: sched.char_count,
          target_reps: Store.getTargetReps(sched),
          total_reps: prog.total_reps,
          is_done: prog.is_done,
          is_weak: prog.is_weak,
          note: prog.note
        }
      : null;

    const res = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'upload_audio',
        token: (settings.apiToken || '').trim(),
        schedule_id: scheduleId,
        filename: file.name || `${scheduleId}.m4a`,
        mime_type: file.type || 'audio/mpeg',
        base64,
        schedule_row: scheduleRow
      })
    });
    if (!res.ok) throw new Error(`上傳失敗（HTTP ${res.status}）`);
    const data = await res.json();
    if (!data || !data.ok || !data.file_id) {
      throw new Error((data && data.error) || '雲端上傳失敗，請確認 GAS 已更新至 v2.0 並授權 Google Drive');
    }

    // 立即快取剛上傳的本機音檔，馬上按播放不用重新下載
    await saveBlobToCache(data.file_id, file);
    Store.saveAudioInfo(scheduleId, data.file_id, data.file_name || file.name);
    // 清理本機舊音檔快取，避免重複佔用瀏覽器空間
    if (prevFileId && prevFileId !== data.file_id) {
      await deleteBlobFromCache(prevFileId);
    }
    if (data.replaced_file_id && data.replaced_file_id !== prevFileId && data.replaced_file_id !== data.file_id) {
      await deleteBlobFromCache(data.replaced_file_id);
    }
    return data;
  }

  /**
   * 刪除指定進度的音檔（同步通知 GAS 將 Google Drive 檔案移至垃圾桶，並清掉本機快取）
   */
  async function deleteAudio(scheduleId) {
    if (!scheduleId) throw new Error('缺少進度編號');
    const Store = window.ReciteStore;
    const settings = Store.getSettings();
    const prog = Store.getProgress(scheduleId);
    const oldFileId = prog.audio_file_id || '';
    const gasUrl = (settings.gasUrl || '').trim();

    if (state.scheduleId === scheduleId) {
      stop();
    }

    if (gasUrl) {
      const res = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'delete_audio',
          token: (settings.apiToken || '').trim(),
          schedule_id: scheduleId
        })
      });
      if (!res.ok) throw new Error(`刪除雲端音檔失敗（HTTP ${res.status}）`);
      const data = await res.json();
      if (!data || data.ok === false) {
        throw new Error((data && data.error) || '刪除雲端音檔失敗');
      }
      if (!data.deleted) {
        throw new Error('GAS 尚未更新至 v2.10，請先更新部署 Code.gs 後再刪除雲端音檔');
      }
    }

    if (oldFileId) {
      await deleteBlobFromCache(oldFileId);
    }
    Store.clearAudioInfo(scheduleId);
    return { ok: true, deletedFileId: oldFileId };
  }

  async function playTimes(scheduleId, fileId, repeatCount = 1, options = {}) {
    if (!fileId) throw new Error('此進度尚未綁定音檔');
    clearLoopTimer();
    audioEl.pause();

    state.scheduleId = scheduleId;
    state.fileId = fileId;
    state.targetRounds = Math.max(1, Number(repeatCount) || 1);
    state.currentRound = 1;
    state.currentTime = 0;
    state.autoCount = Boolean(options && options.autoCount);

    // 先檢查是否已有快取（有快取時可在同一點擊事件內同步播放，對 iOS Safari 最友善）
    const cachedUrl = await getCachedBlobUrl(fileId);
    let urlToPlay = cachedUrl;

    if (!urlToPlay) {
      state.status = 'loading';
      emitState();
      try {
        urlToPlay = await fetchAudioBlobUrl(fileId);
      } catch (err) {
        state.status = 'idle';
        state.currentRound = 0;
        emitState();
        throw err;
      }
    }

    // 若載入途中已被停止或切換成別首，放棄播放
    if (state.fileId !== fileId) return;

    if (audioEl.src !== urlToPlay) {
      audioEl.src = urlToPlay;
    }
    audioEl.currentTime = 0;
    audioEl.playbackRate = state.speed;

    try {
      await audioEl.play();
      state.status = 'playing';
      emitState();
    } catch (err) {
      state.status = 'paused';
      emitState();
      if (err && err.name === 'NotAllowedError') {
        throw new Error('音檔已載入完成，請再點一次播放按鈕即可開始');
      }
      throw new Error('瀏覽器無法播放此音檔格式（建議使用 .m4a 或 .mp3）');
    }
  }

  function togglePause() {
    if (state.status === 'playing') {
      clearLoopTimer();
      audioEl.pause();
      state.status = 'paused';
      emitState();
    } else if (state.status === 'paused' && state.fileId) {
      audioEl.playbackRate = state.speed;
      audioEl.play()
        .then(() => {
          state.status = 'playing';
          emitState();
        })
        .catch(() => {});
    }
  }

  function stop() {
    clearLoopTimer();
    audioEl.pause();
    try {
      audioEl.currentTime = 0;
    } catch (_) {}
    state.status = 'idle';
    state.currentRound = 0;
    state.currentTime = 0;
    state.autoCount = false;
    emitState();
  }

  function seekTo(ratio) {
    if (!audioEl.duration || isNaN(audioEl.duration)) return;
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    audioEl.currentTime = clamped * audioEl.duration;
    state.currentTime = audioEl.currentTime;
    emitState();
  }

  function cycleSpeed() {
    const speeds = [0.8, 1.0, 1.2];
    const idx = speeds.indexOf(state.speed);
    state.speed = speeds[(idx + 1) % speeds.length];
    audioEl.playbackRate = state.speed;
    emitState();
    return state.speed;
  }

  // Audio 元素事件
  audioEl.addEventListener('loadedmetadata', () => {
    state.duration = isNaN(audioEl.duration) ? 0 : audioEl.duration;
    emitState();
  });

  audioEl.addEventListener('timeupdate', () => {
    state.currentTime = audioEl.currentTime || 0;
    if (!isNaN(audioEl.duration) && audioEl.duration > 0) {
      state.duration = audioEl.duration;
    }
    emitState();
  });

  audioEl.addEventListener('ended', () => {
    if (state.status !== 'playing') return;
    if (state.currentRound < state.targetRounds) {
      state.currentRound += 1;
      emitState();
      clearLoopTimer();
      loopDelayTimer = setTimeout(() => {
        if (state.status !== 'playing') return;
        audioEl.currentTime = 0;
        audioEl.playbackRate = state.speed;
        audioEl.play().catch(() => {
          state.status = 'paused';
          emitState();
        });
      }, LOOP_PAUSE_MS);
    } else {
      const finished = {
        scheduleId: state.scheduleId,
        targetRounds: state.targetRounds,
        autoCount: Boolean(state.autoCount)
      };
      state.status = 'idle';
      state.currentRound = 0;
      state.currentTime = 0;
      state.autoCount = false;
      emitState();
      onComplete(finished);
    }
  });

  function getState() {
    return { ...state };
  }

  function setListeners({ onChange, onDone, onRecord, onSpeech }) {
    if (onChange) onStateChange = onChange;
    if (onDone) onComplete = onDone;
    if (onRecord) onRecordChange = onRecord;
    if (onSpeech) onSpeechChange = onSpeech;
  }

  return {
    uploadAudio,
    deleteAudio,
    generateTtsAudio,
    playTimes,
    togglePause,
    stop,
    seekTo,
    cycleSpeed,
    getState,
    startRecording,
    stopRecording,
    discardRecording,
    togglePreviewPlay,
    uploadRecordedAudio,
    getRecordState,
    speakTimes,
    stopSpeech,
    getSpeechState,
    setListeners
  };
})();
