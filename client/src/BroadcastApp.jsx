import { useEffect, useRef, useState } from 'react';
import AuthModal from './AuthModal.jsx';
import { ApiError, postJson, requestApi } from './api.js';
import { useMatchData } from './useMatchData.js';

const tabItems = [
  { id: 'feed', label: 'Live Feed' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predict', label: 'Predict & Board' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' }
];

const quickQuestions = [
  'Who is the top scorer?',
  'Current run rate?',
  'Who took the most wickets?'
];

function readAuth() {
  try {
    const stored = JSON.parse(localStorage.getItem('krikbuzz-live.auth.v1') || 'null');
    return stored?.token && stored?.user ? stored : null;
  } catch {
    return null;
  }
}

function formatOvers(legalBalls) {
  const balls = Number(legalBalls) || 0;
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

function describeBall(ball) {
  if (ball.isWicket) return `${ball.batter || 'Batter'} is out${ball.wicketType ? `, ${ball.wicketType}` : ''}.`;
  if (ball.extras?.type === 'wd') return `Wide from ${ball.bowler || 'the bowler'}; ${ball.totalRuns} added.`;
  if (ball.extras?.type === 'nb') return `No-ball from ${ball.bowler || 'the bowler'}; ${ball.totalRuns} added.`;
  if (Number(ball.runsOffBat) === 6) return `${ball.batter || 'Batter'} launches it for six.`;
  if (Number(ball.runsOffBat) === 4) return `${ball.batter || 'Batter'} finds the boundary for four.`;
  if (!Number(ball.runsOffBat)) return `Dot ball from ${ball.bowler || 'the bowler'}.`;
  return `${ball.batter || 'Batter'} takes ${ball.runsOffBat} run${Number(ball.runsOffBat) === 1 ? '' : 's'}.`;
}

function deliveryLabel(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extras?.type === 'wd') return 'WD';
  if (ball.extras?.type === 'nb') return 'NB';
  return Number(ball.totalRuns) === 0 ? '·' : String(ball.totalRuns);
}

function deliveryTone(ball) {
  if (ball.isWicket) return 'wicket';
  if (ball.extras?.type === 'wd' || ball.extras?.type === 'nb') return 'extra';
  if (Number(ball.runsOffBat) === 6) return 'six';
  if (Number(ball.runsOffBat) === 4) return 'four';
  return 'quiet';
}

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function Icon({ name }) {
  const paths = {
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    mic: <><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8" /></>,
    send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>,
    volume: <><path d="M11 5 6 9H3v6h3l5 4Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7m3-10a9 9 0 0 1 0 13" /></>,
    check: <path d="m5 12 4 4L19 6" />
  };

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

function Header({ auth, onSignIn, onSignOut, pushEnabled, onTogglePush, pushFeedback }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const match = auth ? `Hi, ${auth.user.name.split(' ')[0]}` : 'Sign in';
  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);
  return (
    <header className="topline">
      <a className="brand-lockup" href="/" aria-label="Krikbuzz Live home">
        <span className="brand-symbol">K</span>
        <span>
          <strong>Krikbuzz</strong>
          <small>LIVE MATCH CENTER</small>
        </span>
      </a>
      <div className="topline-actions">
        <div className="push-control">
          <button
            className={pushEnabled ? 'icon-button notification-button enabled' : 'icon-button notification-button'}
            type="button"
            aria-label={pushEnabled ? 'Disable wicket alerts' : 'Enable wicket alerts'}
            aria-pressed={pushEnabled}
            onClick={onTogglePush}
          >
            <Icon name={pushEnabled ? 'check' : 'bell'} />
          </button>
          <span className="push-label">Wicket alerts</span>
          {pushFeedback && <span className="push-tooltip" role="status">{pushFeedback}</span>}
        </div>
        {auth ? (
          <div className="user-menu-wrap">
            <button
              className="user-button"
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span className="avatar">{auth.user.name.slice(0, 1).toUpperCase()}</span>
              <span className="user-name">{match}</span>
            </button>
            {menuOpen && (
              <div className="user-menu" role="menu" aria-label="User menu">
                <span className="user-menu-email">{auth.user.email}</span>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onSignOut();
                  }}
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        ) : (
          <button className="sign-in-button" type="button" onClick={onSignIn}>
            <Icon name="user" />
            <span>Sign in</span>
          </button>
        )}
      </div>
    </header>
  );
}

function Scoreboard({ match, matchId, latestBall, data, loading, isOnline, socketStatus }) {
  const scorecard = match?.scorecard || {};
  const overs = scorecard.overs
    ?? (latestBall?.scoreSnapshot?.legalBalls !== undefined
      ? formatOvers(latestBall.scoreSnapshot.legalBalls)
      : '0.0');
  const teamA = match?.teams?.a || 'India Legends';
  const teamB = match?.teams?.b || 'Australia XI';
  const currentScore = `${scorecard.runs ?? 0}/${scorecard.wickets ?? 0}`;
  const socketLabel = !isOnline
    ? 'Offline'
    : socketStatus === 'live'
      ? 'LIVE'
      : `Reconnecting… syncing from #${data.lastSeq}`;

  return (
    <section className="scoreboard" aria-label="Live match scoreboard" aria-live="polite">
      <div className="scoreboard-topline">
        <div className="match-meta">
          <span className="live-dot" aria-hidden="true" />
          <span>{match?.format || 'T20'} · ALWAYS LIVE</span>
          {matchId === 'demo' && (
            <span className="simulated-badge">Simulated Live Feed · 2.8s/ball</span>
          )}
          <span className="meta-divider">/</span>
          <span className="match-title">{match?.title || `${teamA} vs ${teamB}`}</span>
        </div>
        <span className={`connection-badge ${!isOnline ? 'offline' : socketStatus === 'live' ? 'connected' : 'syncing'}`}>
          <span className="connection-dot" />
          {socketLabel}
        </span>
      </div>
      <div className="scoreboard-content">
        <div className="teams-score">
          <div className="team-block">
            <span className="team-initial">{teamA.slice(0, 1)}</span>
            <span className="team-name">{teamA}</span>
          </div>
          <div className="match-score">
            {loading && !match ? (
              <span className="skeleton score-skeleton" />
            ) : (
              <>
                <strong>{currentScore.split('/')[0]}</strong>
                <span className="score-slash">/</span>
                <strong>{currentScore.split('/')[1]}</strong>
              </>
            )}
            <span className="overs-label">{overs} ov</span>
          </div>
          <div className="team-block team-away">
            <span className="team-initial away-initial">{teamB.slice(0, 1)}</span>
            <span className="team-name">{teamB}</span>
          </div>
        </div>
        <div className="score-metrics">
          <div><span>INNINGS</span><strong>{match?.currentInnings || 1}<small> / 2</small></strong></div>
          <div><span>CRR</span><strong>{Number(scorecard.runRate || 0).toFixed(2)}</strong></div>
          <div><span>LAST BALL</span><strong>{latestBall ? deliveryLabel(latestBall) : '—'}</strong></div>
        </div>
      </div>
      <div className="recent-strip">
        <div className="recent-strip-title">
          <span>RECENT</span>
          <span className="recent-live-dot" />
        </div>
        <div className="delivery-pills" aria-label="Recent deliveries">
          {data.balls.slice(-6).map((ball) => (
            <span
              key={ball.seq}
              className={`delivery-pill ${deliveryTone(ball)}`}
              aria-label={`Sequence ${ball.seq}: ${deliveryLabel(ball)}`}
              title={ball.commentary || describeBall(ball)}
            >
              {deliveryLabel(ball)}
            </span>
          ))}
          {!data.balls.length && <span className="recent-placeholder">Waiting for first ball</span>}
        </div>
        <span className="score-sequence">SEQ #{data.lastSeq}</span>
      </div>
    </section>
  );
}

function MatchSwitcher({ matches, selectedMatchId, onSelect }) {
  if (!matches.length) return null;
  return (
    <nav className="match-switcher" aria-label="Choose a match">
      {matches.map((match) => {
        const id = match.id || match._id;
        return (
          <button
            className={id === selectedMatchId ? 'match-switcher-item selected' : 'match-switcher-item'}
            type="button"
            key={id}
            aria-pressed={id === selectedMatchId}
            onClick={() => onSelect(id)}
          >
            <span className={`match-switcher-status ${match.status === 'live' ? 'live' : ''}`} />
            <span>{match.teams?.a} <span className="match-switcher-vs">vs</span> {match.teams?.b}</span>
            <small>{match.status}</small>
          </button>
        );
      })}
    </nav>
  );
}

function LiveFeedPanel({ data, summaries, loading, loadError }) {
  const balls = [...data.balls].reverse();
  return (
    <div className="panel-stack">
      <section className="surface-card feed-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">BALL-BY-BALL</p>
            <h2>Live feed</h2>
          </div>
          <span className="subtle-count">{data.lastSeq ? `#${data.lastSeq}` : 'Ready'}</span>
        </div>
        {loading && !balls.length ? (
          <div className="feed-skeleton" aria-label="Loading live feed">
            <span className="skeleton" /><span className="skeleton" /><span className="skeleton" />
          </div>
        ) : balls.length ? (
          <ol className="feed-list">
            {balls.map((ball) => (
              <li className="feed-row" key={ball.seq}>
                <span className={`feed-result ${deliveryTone(ball)}`}>{deliveryLabel(ball)}</span>
                <span className="feed-over">{ball.over}.{ball.ballInOver}</span>
                <span className="feed-copy">
                  <strong>
                    {ball.batter || 'Batter'}
                    <span className={`commentary-source ${ball.commentarySource === 'ai' ? 'ai' : 'fallback'}`}>
                      {ball.commentarySource === 'ai' ? 'AI' : 'Instant'}
                    </span>
                  </strong>
                  <span>{ball.commentary || describeBall(ball)}</span>
                </span>
                <span className="feed-total">{ball.totalRuns || 0}</span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="empty-state">
            <span className="empty-ball">●</span>
            <strong>No deliveries yet</strong>
            <p>{loadError || 'The live feed will appear here as soon as play begins.'}</p>
          </div>
        )}
      </section>
      <section className="surface-card summaries-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">G2 MATCH INTELLIGENCE</p>
            <h2>Innings summaries</h2>
          </div>
          <span className="summary-spark" aria-hidden="true">✦</span>
        </div>
        {summaries.length ? summaries.slice(0, 2).map((summary) => (
          <article className="summary-entry" key={summary._id || `${summary.cycleNumber}-${summary.innings}`}>
            <div className="summary-title-row">
              <strong>Innings {summary.innings}</strong>
              <span>Cycle {summary.cycleNumber}</span>
            </div>
            <p className="summary-text">{summary.summaryText}</p>
            <ul className="highlight-list">
              {(summary.highlights || []).slice(0, 3).map((highlight, index) => (
                <li key={`${summary._id || summary.innings}-${index}`}>{highlight}</li>
              ))}
            </ul>
          </article>
        )) : (
          <p className="empty-copy">AI-generated innings insights will appear when an innings ends.</p>
        )}
      </section>
    </div>
  );
}

function PredictionPanel({ matchId, match, latestBall, leaderboard, auth, onSignIn }) {
  const innings = match?.currentInnings || 1;
  const nextOver = latestBall && Number(latestBall.innings) === innings
    ? Number(latestBall.over) + 1
    : 0;
  const [prediction, setPrediction] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setPrediction(null);
  }, [matchId, innings, nextOver]);

  async function submit(bucket) {
    if (!auth) {
      onSignIn();
      setPrediction({ status: 'error', text: 'Sign in to lock your prediction.' });
      return;
    }
    if (submitting || prediction?.status === 'submitted' || prediction?.status === 'locked') return;

    setSubmitting(true);
    setPrediction(null);
    try {
      await postJson(
        `/api/matches/${encodeURIComponent(matchId)}/predictions`,
        { innings, over: nextOver, bucket },
        auth.token
      );
      setPrediction({ status: 'submitted', bucket, text: `Locked in: ${bucket} runs.` });
    } catch (error) {
      const locked = error instanceof ApiError && error.status === 409;
      setPrediction({
        status: locked ? 'locked' : 'error',
        bucket,
        text: locked ? 'This over has started. Predictions are locked.' : error.message
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="panel-stack">
      <section className="surface-card prediction-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">MAKE YOUR CALL</p>
            <h2>Predict the next over</h2>
          </div>
          <span className="prediction-icon">◎</span>
        </div>
        <p className="muted-copy">
          Innings {innings}<span className="dot-separator">·</span>Over {nextOver + 1}
        </p>
        <p className="prediction-question">How many runs will come off the next over?</p>
        <div className="bucket-buttons">
          {['0-5', '6-10', '11+'].map((bucket) => (
            <button
              className={prediction?.bucket === bucket ? 'bucket-button chosen' : 'bucket-button'}
              type="button"
              key={bucket}
              disabled={submitting || prediction?.status === 'submitted' || prediction?.status === 'locked'}
              onClick={() => {
                setPrediction({ bucket });
                void submit(bucket);
              }}
            >
              <strong>{bucket}</strong>
              <span>{bucket === '0-5' ? 'Low' : bucket === '6-10' ? 'Steady' : 'Big over'}</span>
            </button>
          ))}
        </div>
        {submitting && <p className="form-feedback">Locking your pick…</p>}
        {prediction?.text && (
          <p className={`form-feedback ${prediction.status === 'error' || prediction.status === 'locked' ? 'error-feedback' : 'success-feedback'}`} role="status">
            {prediction.text}
          </p>
        )}
        {!auth && <button className="text-button" type="button" onClick={onSignIn}>Sign in to earn points</button>}
      </section>
      <section className="surface-card leaderboard-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">FAN STANDINGS</p>
            <h2>Live leaderboard</h2>
          </div>
          <span className="standings-label">POINTS</span>
        </div>
        {leaderboard.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th scope="col">#</th><th scope="col">Fan</th><th scope="col">Exact</th><th scope="col">Pts</th></tr></thead>
              <tbody>
                {leaderboard.map((entry, index) => (
                  <tr key={entry.userId}>
                    <td><span className={index === 0 ? 'rank rank-first' : 'rank'}>{index + 1}</span></td>
                    <td className="leader-name">{entry.userName}</td>
                    <td>{entry.exactHits}</td>
                    <td className="leader-points">{entry.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state compact-empty">
            <strong>Leaderboard is warming up</strong>
            <p>Make a prediction to claim your place.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ChatPanel({ matchId, messages, setMessages, auth, onSignIn }) {
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  async function sendMessage(event) {
    event.preventDefault();
    const cleanText = text.trim();
    if (!cleanText || sending) return;
    if (!auth) {
      onSignIn();
      setFeedback('Sign in to join the conversation.');
      return;
    }

    setFeedback('');
    setSending(true);
    try {
      const result = await postJson(
        `/api/matches/${encodeURIComponent(matchId)}/chat`,
        { text: cleanText },
        auth.token
      );
      setMessages((previous) => [
        ...previous.filter((message) => (message.id || message._id) !== result.message.id),
        result.message
      ]);
      setText('');
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        setFeedback(`Chat rate limit reached. Try again in ${error.retryAfter || 'a few'} seconds.`);
      } else if (error instanceof ApiError && error.status === 422) {
        setFeedback('That message was blocked by AI moderation. Please keep it respectful.');
      } else {
        setFeedback(error.message || 'Message could not be sent.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="surface-card chat-card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">THE FAN STAND</p>
          <h2>Fan chat</h2>
        </div>
        <span className="chat-online"><span className="recent-live-dot" /> LIVE</span>
      </div>
      <div className="chat-messages" aria-live="polite" aria-label="Fan chat messages">
        {messages.length ? messages.map((message) => (
          <article className="chat-message" key={message.id || message._id}>
            <span className="chat-avatar">{(message.userName || 'F').slice(0, 1).toUpperCase()}</span>
            <div>
              <div className="chat-message-meta">
                <strong>{message.userName || 'Fan'}</strong>
                <time dateTime={message.createdAt}>
                  {message.createdAt ? new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                </time>
              </div>
              <p>{message.text}</p>
            </div>
          </article>
        )) : (
          <div className="empty-state">
            <strong>It’s quiet in the stands</strong>
            <p>Be the first fan to send a message.</p>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form className="chat-compose" onSubmit={sendMessage}>
        <label className="screen-reader-only" htmlFor="chat-message">Write a chat message</label>
        <input
          id="chat-message"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={auth ? 'Say something about the match…' : 'Sign in to join the chat'}
          maxLength={300}
          disabled={!auth || sending}
        />
        <button className="send-button" type="submit" disabled={!auth || !text.trim() || sending} aria-label="Send message">
          <Icon name="send" />
        </button>
      </form>
      <div className="chat-compose-meta">
        {feedback ? <p className="form-feedback error-feedback" role="status">{feedback}</p> : <span>Keep it friendly. Messages are moderated.</span>}
        <span>{text.length}/300</span>
      </div>
    </section>
  );
}

function AskPanel({ matchId }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [speakReply, setSpeakReply] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const recognitionRef = useRef(null);

  useEffect(() => {
    if (!speakReply || !answer || !('speechSynthesis' in window)) return undefined;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(answer);
    utterance.lang = 'en-IN';
    window.speechSynthesis.speak(utterance);
    return () => window.speechSynthesis.cancel();
  }, [answer, speakReply]);

  useEffect(() => () => recognitionRef.current?.stop(), []);

  async function submitQuestion(text = question) {
    const cleanQuestion = text.trim();
    if (!cleanQuestion || loading) return;
    setQuestion(cleanQuestion);
    setError('');
    setAnswer('');
    setLoading(true);
    try {
      const result = await postJson(
        `/api/matches/${encodeURIComponent(matchId)}/ask`,
        { question: cleanQuestion }
      );
      setAnswer(result.answer);
    } catch (requestError) {
      setError(requestError.message || 'Ask the Match is unavailable right now.');
    } finally {
      setLoading(false);
    }
  }

  function toggleVoice() {
    if (recording) {
      recognitionRef.current?.stop();
      return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      setError('Voice input is not supported in this browser. You can still type your question.');
      return;
    }

    const recognition = new Recognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.continuous = false;
    let finalText = '';
    let submitted = false;
    setTranscript('');
    setError('');
    setRecording(true);
    recognitionRef.current = recognition;
    recognition.onresult = (event) => {
      let interimText = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalText += result[0].transcript;
        else interimText += result[0].transcript;
      }
      setTranscript(`${finalText} ${interimText}`.trim());
      if (finalText.trim() && !submitted) {
        submitted = true;
        void submitQuestion(finalText.trim());
      }
    };
    recognition.onerror = () => {
      setRecording(false);
      setError('Voice capture stopped. Try again or type your question.');
    };
    recognition.onend = () => setRecording(false);
    recognition.start();
  }

  return (
    <section className="surface-card ask-card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">GROUNDED IN THE LIVE FEED</p>
          <h2>Ask the match</h2>
        </div>
        <span className="ai-orbit" aria-hidden="true">✦</span>
      </div>
      <p className="muted-copy">Answers come only from recorded match data. No guesswork.</p>
      <form className="ask-form" onSubmit={(event) => {
        event.preventDefault();
        void submitQuestion();
      }}>
        <label className="screen-reader-only" htmlFor="ask-question">Ask a question about the match</label>
        <input
          id="ask-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={300}
          placeholder="Ask about the score, players or latest over…"
        />
        <button className="primary-button ask-submit" type="submit" disabled={loading || !question.trim()}>
          {loading ? 'Thinking…' : 'Ask'}
        </button>
      </form>
      <div className="voice-controls">
        <button
          className={recording ? 'voice-button recording' : 'voice-button'}
          type="button"
          onClick={toggleVoice}
          aria-label={recording ? 'Stop voice question' : 'Ask with voice'}
          aria-pressed={recording}
        >
          <Icon name="mic" />
          <span>{recording ? 'Listening…' : 'Ask with voice'}</span>
        </button>
        <button
          className={speakReply ? 'voice-button selected' : 'voice-button'}
          type="button"
          aria-pressed={speakReply}
          onClick={() => setSpeakReply((current) => !current)}
        >
          <Icon name="volume" />
          <span>Speak replies</span>
        </button>
        {recording && <span className="recording-pulse" aria-hidden="true" />}
      </div>
      {transcript && <p className="transcript-line" aria-live="polite">“{transcript}”</p>}
      <div className="quick-asks" aria-label="Quick questions">
        {quickQuestions.map((item) => (
          <button type="button" key={item} onClick={() => void submitQuestion(item)} disabled={loading}>
            {item}
          </button>
        ))}
      </div>
      {error && <p className="form-feedback error-feedback" role="alert">{error}</p>}
      {loading && <div className="answer-placeholder skeleton" aria-label="Generating answer" />}
      {answer && !loading && (
        <article className="answer-card" aria-live="polite">
          <div className="answer-badges">
            <span className="answer-label">MATCH ANSWER</span>
            <span className="grounded-badge">Verified against live DB</span>
          </div>
          <p>{answer}</p>
        </article>
      )}
    </section>
  );
}

function ScorecardSidebar({ match, loading }) {
  const scorecard = match?.scorecard;
  const batting = [...(scorecard?.batting || [])].sort((a, b) => b.runs - a.runs).slice(0, 4);
  const bowling = [...(scorecard?.bowling || [])]
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)
    .slice(0, 3);

  return (
    <section className="surface-card scorecard-card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">MATCH SNAPSHOT</p>
          <h2>Scorecard</h2>
        </div>
        <span className="scorecard-format">{match?.format || 'T20'}</span>
      </div>
      {loading && !match ? (
        <div className="scorecard-skeleton">
          <span className="skeleton" /><span className="skeleton" /><span className="skeleton" />
        </div>
      ) : (
        <>
          <p className="table-section-label">BATTING</p>
          {batting.length ? (
            <div className="table-scroll">
              <table className="data-table scorecard-table">
                <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">SR</th></tr></thead>
                <tbody>{batting.map((player) => (
                  <tr key={player.batter}>
                    <td className="player-name">{player.batter || 'Batter'}{player.out && <span className="out-dot" aria-label="out"> •</span>}</td>
                    <td className="player-runs">{player.runs}</td>
                    <td>{player.balls}</td>
                    <td>{Number(player.strikeRate || 0).toFixed(1)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="empty-copy">No batting figures yet.</p>}
          <p className="table-section-label bowling-label">BOWLING</p>
          {bowling.length ? (
            <div className="table-scroll">
              <table className="data-table scorecard-table">
                <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">W</th><th scope="col">ECO</th></tr></thead>
                <tbody>{bowling.map((player) => (
                  <tr key={player.bowler}>
                    <td className="player-name">{player.bowler || 'Bowler'}</td>
                    <td>{player.overs}</td>
                    <td className="player-runs">{player.wickets}</td>
                    <td>{Number(player.economy || 0).toFixed(1)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="empty-copy">No bowling figures yet.</p>}
        </>
      )}
    </section>
  );
}

function ManhattanChart({ overTotals = [] }) {
  const [activeOver, setActiveOver] = useState(null);
  const width = 760;
  const height = 180;
  const left = 22;
  const right = 18;
  const top = 27;
  const baseline = 143;
  const plotWidth = width - left - right;
  const plotHeight = baseline - top;
  const maxRuns = Math.max(1, ...overTotals.map((item) => Number(item.runs) || 0));
  const step = overTotals.length ? plotWidth / overTotals.length : plotWidth;
  const barWidth = Math.min(24, step * 0.62);
  const active = overTotals[activeOver];

  if (!overTotals.length) {
    return <p className="empty-copy chart-empty">Over totals will appear as play progresses.</p>;
  }

  return (
    <div className="manhattan-chart-wrap">
      <svg
        className="manhattan-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Runs scored in each over"
      >
        <line x1={left} y1={baseline} x2={width - right} y2={baseline} className="chart-baseline" />
        {active && (
          <text x={width / 2} y="14" textAnchor="middle" className="chart-tooltip">
            Over {Number(active.over) + 1} · {active.runs} {Number(active.runs) === 1 ? 'run' : 'runs'}
          </text>
        )}
        {overTotals.map((item, index) => {
          const runs = Number(item.runs) || 0;
          const barHeight = (runs / maxRuns) * plotHeight;
          const x = left + (step * index) + ((step - barWidth) / 2);
          const y = baseline - barHeight;
          const label = `Over ${Number(item.over) + 1}: ${runs} ${runs === 1 ? 'run' : 'runs'}${item.wickets ? `, ${item.wickets} ${item.wickets === 1 ? 'wicket' : 'wickets'}` : ''}`;

          return (
            <g
              key={item.over}
              tabIndex={0}
              role="img"
              aria-label={label}
              onMouseEnter={() => setActiveOver(index)}
              onMouseLeave={() => setActiveOver(null)}
              onFocus={() => setActiveOver(index)}
              onBlur={() => setActiveOver(null)}
            >
              <title>{label}</title>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={Math.max(barHeight, 1)}
                rx="3"
                className="chart-bar"
              />
              {Number(item.wickets) > 0 && (
                <circle cx={x + (barWidth / 2)} cy={Math.max(top - 5, y - 7)} r="3.5" className="chart-wicket" />
              )}
              <text
                x={x + (barWidth / 2)}
                y={baseline + 17}
                textAnchor="middle"
                className="chart-over-label"
              >
                {Number(item.over) + 1}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="chart-axis-caption"><span>OVER</span><span>RUNS</span></div>
    </div>
  );
}

function ScorecardTab({ match, loading }) {
  const scorecard = match?.scorecard || {};
  const batting = scorecard.batting || [];
  const bowling = scorecard.bowling || [];
  const extras = scorecard.extras || {};
  const partnership = scorecard.partnership || {};
  const partnershipNames = partnership.batters?.join(' & ') || 'New partnership';

  return (
    <section className="surface-card full-scorecard">
      <div className="section-heading">
        <div>
          <p className="eyebrow">INNINGS {scorecard.innings || match?.currentInnings || 1}</p>
          <h2>Full scorecard</h2>
        </div>
        <span className="scorecard-format">{match?.format || 'T20'}</span>
      </div>
      <div className="manhattan-section">
        <div className="table-section-heading">
          <p className="table-section-label">MANHATTAN · RUNS PER OVER</p>
          <span>Hover or focus a bar for exact runs</span>
        </div>
        <ManhattanChart overTotals={scorecard.overTotals} />
      </div>
      {loading && !match ? (
        <div className="scorecard-skeleton">
          <span className="skeleton" /><span className="skeleton" /><span className="skeleton" />
        </div>
      ) : (
        <>
          <p className="table-section-label full-table-label">BATTING</p>
          {batting.length ? (
            <div className="table-scroll">
              <table className="data-table full-scorecard-table batting-table">
                <thead><tr>
                  <th scope="col">Batter</th><th scope="col">Status</th><th scope="col">R</th>
                  <th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th>
                </tr></thead>
                <tbody>{batting.map((player) => (
                  <tr key={player.batter}>
                    <td className="player-name">{player.batter || 'Batter'}</td>
                    <td className={player.out ? 'dismissal-status' : 'not-out-status'}>
                      {player.out ? 'Out' : player.notOut === false ? '—' : 'Not out'}
                    </td>
                    <td className="player-runs">{player.runs}</td>
                    <td>{player.balls}</td>
                    <td>{player.fours}</td>
                    <td>{player.sixes}</td>
                    <td>{Number(player.strikeRate || 0).toFixed(1)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="empty-copy full-scorecard-empty">No batting figures yet.</p>}
          <p className="table-section-label full-table-label">BOWLING</p>
          {bowling.length ? (
            <div className="table-scroll">
              <table className="data-table full-scorecard-table bowling-table">
                <thead><tr>
                  <th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th>
                  <th scope="col">W</th><th scope="col">Econ</th>
                </tr></thead>
                <tbody>{bowling.map((player) => (
                  <tr key={player.bowler}>
                    <td className="player-name">{player.bowler || 'Bowler'}</td>
                    <td>{player.overs}</td>
                    <td>{player.runs}</td>
                    <td className="player-runs">{player.wickets}</td>
                    <td>{Number(player.economy || 0).toFixed(2)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="empty-copy full-scorecard-empty">No bowling figures yet.</p>}
          <div className="scorecard-summary-bar">
            <article className="scorecard-summary">
              <span className="summary-bar-label">EXTRAS</span>
              <strong>{extras.total || 0}</strong>
              <small>
                B {extras.byes || 0} · LB {extras.legByes || 0} · W {extras.wides || 0}
                {' · '}NB {extras.noBalls || 0} · P {extras.penalty || 0}
              </small>
            </article>
            <article className="scorecard-summary">
              <span className="summary-bar-label">CURRENT PARTNERSHIP</span>
              <strong>{partnership.runs || 0} <small>runs</small></strong>
              <small>{partnershipNames} · {partnership.balls || 0} balls</small>
            </article>
          </div>
        </>
      )}
    </section>
  );
}

function AdminBar({ auth, matchId }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (auth?.user?.role !== 'admin' || matchId !== 'demo') return null;

  async function trigger(action) {
    setBusy(true);
    setMessage('');
    try {
      await postJson('/api/matches/demo/simulate', { action }, auth.token);
      setMessage(`${action[0].toUpperCase()}${action.slice(1)} action sent.`);
    } catch (error) {
      setMessage(error.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-bar" aria-label="Simulator controls">
      <div><span className="admin-tag">ADMIN</span><strong>Simulator controls</strong></div>
      <div className="admin-actions">
        {['ball', 'six', 'wicket', 'pause', 'resume'].map((action) => (
          <button type="button" key={action} disabled={busy} onClick={() => void trigger(action)}>
            {action}
          </button>
        ))}
      </div>
      {message && <span className="admin-feedback" role="status">{message}</span>}
    </section>
  );
}

export default function BroadcastApp() {
  const {
    data,
    matches,
    selectedMatchId,
    setSelectedMatchId,
    isOnline,
    socketStatus,
    loadError,
    loading,
    messages,
    setMessages,
    summaries
  } = useMatchData();
  const [auth, setAuth] = useState(readAuth);
  const [authOpen, setAuthOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('feed');
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushFeedback, setPushFeedback] = useState('');
  const [wicketAnnouncement, setWicketAnnouncement] = useState('');
  const tabRefs = useRef([]);
  const latestBall = data.balls[data.balls.length - 1];
  const match = data.match;

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => setPushEnabled(Boolean(subscription)))
      .catch((error) => console.error('Unable to inspect push subscription:', error));
  }, []);

  useEffect(() => {
    if (!latestBall?.isWicket) return;
    setWicketAnnouncement(
      `Wicket! ${latestBall.batter || 'Batter'} out, ${latestBall.wicketType || 'dismissed'}.`
    );
  }, [latestBall?.seq, latestBall?.isWicket, latestBall?.batter, latestBall?.wicketType]);

  async function togglePush() {
    setPushFeedback('');
    if (!auth) {
      setPushFeedback('Sign in to receive wicket alerts.');
      setAuthOpen(true);
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushFeedback('Push alerts are not supported in this browser.');
      return;
    }

    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing && pushEnabled) {
        await requestApi('/api/push/subscribe', {
          method: 'DELETE',
          body: JSON.stringify({ endpoint: existing.endpoint }),
          token: auth.token
        });
        await existing.unsubscribe();
        setPushEnabled(false);
        setPushFeedback('Wicket alerts are off.');
        return;
      }

      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushFeedback('Allow notifications in your browser to enable wicket alerts.');
        return;
      }
      const { publicKey } = await requestApi('/api/push/vapid-public-key');
      if (!publicKey) throw new Error('Push alerts are not configured on this server yet.');
      const subscription = existing || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
      const serialized = subscription.toJSON();
      await postJson('/api/push/subscribe', {
        endpoint: subscription.endpoint,
        keys: serialized.keys,
        matchId: selectedMatchId
      }, auth.token);
      setPushEnabled(true);
      setPushFeedback('Wicket alerts are on.');
    } catch (error) {
      setPushFeedback(error.message || 'Could not enable wicket alerts.');
    }
  }

  function signOut() {
    localStorage.removeItem('krikbuzz-live.auth.v1');
    setAuth(null);
    setPushFeedback('');
  }

  function authenticate(result) {
    localStorage.setItem('krikbuzz-live.auth.v1', JSON.stringify(result));
    setAuth(result);
  }

  function handleTabKeyDown(event, index) {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabItems.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabItems.length) % tabItems.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabItems.length - 1;
    else return;
    event.preventDefault();
    setActiveTab(tabItems[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  }

  return (
    <div className="app-shell">
      <div className="sticky-scoreboard-shell">
        <Header
          auth={auth}
          onSignIn={() => setAuthOpen(true)}
          onSignOut={signOut}
          pushEnabled={pushEnabled}
          onTogglePush={() => void togglePush()}
          pushFeedback={pushFeedback}
        />
        <MatchSwitcher
          matches={matches}
          selectedMatchId={selectedMatchId}
          onSelect={setSelectedMatchId}
        />
        <Scoreboard
          match={match}
          matchId={selectedMatchId}
          latestBall={latestBall}
          data={data}
          loading={loading}
          isOnline={isOnline}
          socketStatus={socketStatus}
        />
      </div>

      {!isOnline && (
        <div className="offline-banner" role="status">
          <span className="offline-icon">⌁</span>
          <span>Offline Mode — Last synced at Over {match?.scorecard?.overs || formatOvers(latestBall?.scoreSnapshot?.legalBalls || 0)}</span>
        </div>
      )}
      {loadError && isOnline && <div className="inline-notice" role="status">{loadError}</div>}
      <div className="screen-reader-only" aria-live="assertive">{wicketAnnouncement}</div>
      <AdminBar auth={auth} matchId={selectedMatchId} />

      <main className="broadcast-layout">
        <section className="primary-column" aria-label="Match interaction panels">
          <nav className="feature-tabs" role="tablist" aria-label="Match features">
            {tabItems.map((tab, index) => (
              <button
                key={tab.id}
                ref={(element) => { tabRefs.current[index] = element; }}
                id={`tab-${tab.id}`}
                className={activeTab === tab.id ? 'feature-tab active' : 'feature-tab'}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls={`panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {tab.label}
                {tab.id === 'chat' && <span className="tab-live-dot" aria-label="live" />}
              </button>
            ))}
          </nav>
          <div
            id={`panel-${activeTab}`}
            className="feature-panel"
            role="tabpanel"
            aria-labelledby={`tab-${activeTab}`}
            tabIndex={0}
          >
            {activeTab === 'feed' && (
              <LiveFeedPanel data={data} summaries={summaries} loading={loading} loadError={loadError} />
            )}
            {activeTab === 'scorecard' && <ScorecardTab match={match} loading={loading} />}
            {activeTab === 'predict' && (
              <PredictionPanel
                matchId={selectedMatchId}
                match={match}
                latestBall={latestBall}
                leaderboard={data.leaderboard}
                auth={auth}
                onSignIn={() => setAuthOpen(true)}
              />
            )}
            {activeTab === 'chat' && (
              <ChatPanel
                matchId={selectedMatchId}
                messages={messages}
                setMessages={setMessages}
                auth={auth}
                onSignIn={() => setAuthOpen(true)}
              />
            )}
            {activeTab === 'ask' && <AskPanel matchId={selectedMatchId} />}
          </div>
        </section>

        <aside className="sidebar-column" aria-label="Live scorecard and recent deliveries">
          <ScorecardSidebar match={match} loading={loading} />
          <section className="surface-card match-note-card">
            <p className="eyebrow">MATCHDAY PULSE</p>
            <strong>{match?.status === 'live' ? 'The game is on.' : 'Stay in the moment.'}</strong>
            <p>Live scores, fan calls and every turning point — all in one place.</p>
            <div className="pulse-meter"><span /></div>
            <div className="pulse-meta"><span>LIVE SIGNAL</span><span>{isOnline ? 'CONNECTED' : 'CACHED'}</span></div>
          </section>
        </aside>
      </main>

      <footer className="app-footer">
        <span>KRIKBUZZ LIVE</span>
        <span>Built for every ball.</span>
      </footer>

      {authOpen && (
        <AuthModal
          onClose={() => setAuthOpen(false)}
          onAuthenticated={authenticate}
        />
      )}
    </div>
  );
}
