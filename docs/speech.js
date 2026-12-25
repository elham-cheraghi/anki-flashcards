// Say words instead of typing them. The browser does the listening; Firefox cannot do this yet.
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
export const canListen = Boolean(Recognition);

const PROBLEMS = {
  'not-allowed': 'The browser may not use your microphone. Allow it in the address bar, then try again.',
  'service-not-allowed': 'Speech recognition is turned off in this browser.',
  'audio-capture': 'No microphone was found.',
  'no-speech': 'No words were heard.',
  'language-not-supported': 'This browser cannot understand that language.',
  network: 'The speech service of your browser did not answer.',
};

/** Start listening. Every pause ends a word. Returns a function that stops. */
export function listen(language, { onWord, onHearing, onEnd }) {
  const recognition = new Recognition();
  Object.assign(recognition, { lang: language === 'de' ? 'de-DE' : 'en-US', continuous: true, interimResults: true });
  let problem = '', last = '';
  recognition.onresult = (event) => {
    let hearing = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const heard = event.results[i][0].transcript.trim().replace(/[.,!?]+$/, '');
      if (!event.results[i].isFinal) { hearing += ` ${heard}`; continue; }
      // English needs no capitals here. In German they show that a word is a noun.
      const word = language === 'en' ? heard.toLowerCase() : heard;
      if (word && word !== last) onWord(word);
      last = word;
    }
    onHearing(hearing.trim());
  };
  recognition.onerror = (event) => { if (event.error !== 'aborted') problem = PROBLEMS[event.error] ?? 'Listening stopped. Please try again.'; };
  recognition.onend = () => onEnd(problem);
  recognition.start();
  return () => recognition.stop();
}
