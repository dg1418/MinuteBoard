'use strict';

const ChromeAnalysis = (() => {
  async function analyze(meeting, onProgress = () => {}) {
    const { Summarizer, Translator } = globalThis;
    const korean = /\p{Script=Hangul}/u.test(meeting.text);
    if (!Summarizer || (korean && !Translator)) {
      throw new Error('이 환경에서 Chrome 내장 요약 또는 번역을 사용할 수 없습니다. 데스크톱 Chrome의 localhost 또는 HTTPS에서 실행해 주세요.');
    }

    const resources = [];
    const controller = new AbortController();
    const { signal } = controller;
    const modelStatus = new Map();

    async function runStep(label, timeoutMs, work) {
      let timer;
      let cancel;
      const timeout = new Promise((_, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(() => reject(new Error(label + ' 단계에서 Chrome의 응답을 기다리다 시간이 초과됐습니다. 다시 분석해 주세요.')), timeoutMs);
      });
      try {
        return await Promise.race([work(), timeout]);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
      }
    }

    function showModelStatus(label, status) {
      if (signal.aborted) return;
      modelStatus.set(label, status);
      onProgress([...modelStatus].map(([name, value]) => name + ': ' + value).join(' · '));
    }

    async function prepare(api, options, label) {
      showModelStatus(label, '확인 중');
      return runStep(label + ' 준비', 180_000, async () => {
        const availability = await api.availability(options);
        signal.throwIfAborted();
        if (availability === 'unavailable') {
          throw new Error(label + ' 모델을 이 기기에서 사용할 수 없습니다.');
        }
        showModelStatus(label, availability === 'available' ? '세션 시작 중' : '다운로드 대기 중');
        const model = await api.create({
          ...options,
          signal,
          monitor(monitor) {
            monitor.addEventListener('downloadprogress', event => {
              const percent = Math.floor(100 * event.loaded / (event.total || 1));
              showModelStatus(label, percent >= 100 ? '다운로드 완료 · 세션 시작 중' : '다운로드 ' + percent + '%');
            });
          }
        });
        if (signal.aborted) {
          model.destroy();
          signal.throwIfAborted();
        }
        resources.push(model);
        showModelStatus(label, '준비 완료');
        return model;
      });
    }

    try {
      const models = [prepare(Summarizer, {
        type: 'key-points', format: 'plain-text', length: 'medium',
        expectedInputLanguages: ['en'], outputLanguage: 'en'
      }, '회의 요약')];
      if (korean) {
        models.push(
          prepare(Translator, { sourceLanguage: 'ko', targetLanguage: 'en' }, '한국어 → 영어 번역'),
          prepare(Translator, { sourceLanguage: 'en', targetLanguage: 'ko' }, '영어 → 한국어 번역')
        );
      }
      const [summarizer, toEnglish, toKorean] = await Promise.all(models);
      const transcript = meeting.messages?.length
        ? meeting.messages.map(message => message.author + ': ' + message.text).join('\n\n')
        : meeting.text;
      let input = transcript;
      if (toEnglish) {
        onProgress('회의 내용을 영어로 번역 중');
        input = await runStep('회의 내용 번역', 60_000, () => toEnglish.translate(transcript, { signal }));
      }
      onProgress('Chrome AI로 회의 요약 생성 중');
      const output = await runStep('요약 생성', 60_000, () => summarizer.summarize(input, { signal }));
      let summary = output;
      if (toKorean) {
        onProgress('요약을 한국어로 번역 중');
        summary = await runStep('요약 번역', 60_000, () => toKorean.translate(output, { signal }));
      }
      summary = summary.trim();
      if (!summary) throw new Error('Chrome AI가 요약을 생성하지 못했습니다.');
      return {
        id: 'chrome-' + meeting.id, meetingId: meeting.id, meetingVersion: meeting.updatedAt,
        summary, decisions: [], actionItems: [], keywords: [], proposals: []
      };
    } catch (error) {
      if (error.name === 'NotAllowedError') {
        throw new Error('Chrome이 모델 시작을 허용하지 않았습니다. 회의 화면에서 저장하고 분석 버튼을 다시 눌러 주세요.');
      }
      throw error;
    } finally {
      controller.abort();
      resources.forEach(model => model.destroy());
    }
  }

  return { analyze };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ChromeAnalysis;
