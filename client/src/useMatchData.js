import { useEffect, useRef, useState } from 'react';
import { requestApi } from './api.js';

const storageKey = 'krikbuzz-live.match.demo.v1';

function blankData() {
  return {
    match: null,
    balls: [],
    lastSeq: 0,
    leaderboard: [],
    lastSyncedAt: null
  };
}

function readCachedData() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (!stored || typeof stored !== 'object') return blankData();
    return {
      ...blankData(),
      ...stored,
      balls: Array.isArray(stored.balls) ? stored.balls.slice(-100) : [],
      leaderboard: Array.isArray(stored.leaderboard) ? stored.leaderboard : [],
      lastSeq: Number.isSafeInteger(stored.lastSeq) ? stored.lastSeq : 0
    };
  } catch {
    return blankData();
  }
}

function mergeBalls(existing, incoming) {
  const bySeq = new Map(existing.map((ball) => [Number(ball.seq), ball]));
  for (const ball of incoming) {
    const seq = Number(ball.seq);
    if (Number.isSafeInteger(seq)) bySeq.set(seq, { ...bySeq.get(seq), ...ball });
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-100);
}

function mergeMessages(existing, incoming) {
  const messages = new Map(existing.map((message) => [message.id || message._id, message]));
  for (const message of incoming) {
    const id = message.id || message._id;
    if (id) messages.set(id, message);
  }
  return [...messages.values()].sort(
    (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
  ).slice(-50);
}

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function applyBall(previous, ball) {
  const seq = Number(ball.seq);
  if (!Number.isSafeInteger(seq) || seq <= previous.lastSeq) return previous;
  const snapshot = ball.scoreSnapshot || {};
  const match = previous.match
    ? {
      ...previous.match,
      lastSeq: Math.max(Number(previous.match.lastSeq || 0), seq),
      currentInnings: Number(ball.innings || previous.match.currentInnings),
      scorecard: {
        ...previous.match.scorecard,
        runs: Number(snapshot.runs ?? previous.match.scorecard?.runs ?? 0),
        wickets: Number(snapshot.wickets ?? previous.match.scorecard?.wickets ?? 0),
        legalBalls: Number(snapshot.legalBalls ?? previous.match.scorecard?.legalBalls ?? 0),
        overs: formatOvers(Number(snapshot.legalBalls ?? previous.match.scorecard?.legalBalls ?? 0)),
        runRate: Number(snapshot.runRate ?? previous.match.scorecard?.runRate ?? 0)
      }
    }
    : previous.match;

  return {
    ...previous,
    match,
    balls: mergeBalls(previous.balls, [ball]),
    lastSeq: seq,
    lastSyncedAt: new Date().toISOString()
  };
}

function applyCommentary(previous, event) {
  return {
    ...previous,
    balls: previous.balls.map((ball) => (
      Number(ball.seq) === Number(event.seq)
        ? { ...ball, commentary: event.commentary }
        : ball
    ))
  };
}

export function useMatchData() {
  const [data, setData] = useState(readCachedData);
  const [summaries, setSummaries] = useState([]);
  const [messages, setMessages] = useState([]);
  const [isOnline, setIsOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine
  );
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const dataRef = useRef(data);
  const socketRef = useRef(null);
  dataRef.current = data;

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        match: data.match,
        balls: data.balls.slice(-100),
        lastSeq: data.lastSeq,
        leaderboard: data.leaderboard,
        lastSyncedAt: data.lastSyncedAt
      }));
    } catch (error) {
      console.error('Unable to persist the live match cache:', error);
    }
  }, [data]);

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  useEffect(() => {
    if (!isOnline) {
      setSocketStatus('offline');
      setLoading(false);
      return undefined;
    }

    let active = true;
    const cursor = Math.max(0, dataRef.current.lastSeq - 100);
    const requests = [
      requestApi('/api/matches'),
      requestApi(`/api/matches/demo/balls?since=${cursor}`),
      requestApi('/api/matches/demo/leaderboard'),
      requestApi('/api/matches/demo/summaries'),
      requestApi('/api/matches/demo/chat')
    ];

    Promise.allSettled(requests).then((results) => {
      if (!active) return;
      const [matchesResult, ballsResult, leaderboardResult, summariesResult, chatResult] = results;
      if (matchesResult.status === 'fulfilled') {
        const match = matchesResult.value.matches?.find(
          (item) => item.id === 'demo' || item._id === 'demo'
        );
        if (match) {
          setData((previous) => ({
            ...previous,
            match,
            lastSeq: Math.max(
              previous.lastSeq,
              ...previous.balls.map((ball) => Number(ball.seq) || 0)
            ),
            lastSyncedAt: new Date().toISOString()
          }));
        }
      }
      if (ballsResult.status === 'fulfilled') {
        const incoming = ballsResult.value.balls || [];
        setData((previous) => {
          const balls = mergeBalls(previous.balls, incoming);
          const latestSeq = balls.reduce((max, ball) => Math.max(max, Number(ball.seq) || 0), 0);
          return {
            ...previous,
            balls,
            lastSeq: Math.max(previous.lastSeq, latestSeq),
            lastSyncedAt: new Date().toISOString()
          };
        });
      }
      if (leaderboardResult.status === 'fulfilled') {
        setData((previous) => ({
          ...previous,
          leaderboard: leaderboardResult.value.leaderboard || []
        }));
      }
      if (summariesResult.status === 'fulfilled') {
        setSummaries(summariesResult.value.summaries || []);
      }
      if (chatResult.status === 'fulfilled') {
        setMessages((previous) => mergeMessages(previous, chatResult.value.messages || []));
      }
      if (matchesResult.status === 'rejected' && ballsResult.status === 'rejected') {
        setLoadError('Live match data is unavailable. Showing your last saved snapshot.');
      } else {
        setLoadError('');
      }
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [isOnline]);

  useEffect(() => {
    if (!isOnline) {
      socketRef.current?.close();
      socketRef.current = null;
      setSocketStatus('offline');
      return undefined;
    }

    let active = true;
    let reconnectTimer;
    let retry = 0;
    let socket;

    const connect = () => {
      if (!active || !navigator.onLine) return;
      const cursor = dataRef.current.lastSeq;
      setSocketStatus(retry === 0 ? 'connecting' : 'reconnecting');
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(
        `${protocol}//${window.location.host}/ws?matchId=demo&since=${cursor}`
      );
      socketRef.current = socket;

      socket.onopen = () => {
        retry = 0;
        if (active) setSocketStatus('live');
      };
      socket.onmessage = (frame) => {
        try {
          const event = JSON.parse(frame.data);
          if (event.type === 'ball') {
            setData((previous) => applyBall(previous, event));
          } else if (event.type === 'commentary') {
            setData((previous) => applyCommentary(previous, event));
          } else if (event.type === 'leaderboard') {
            setData((previous) => ({ ...previous, leaderboard: event.leaderboard || [] }));
          } else if (event.type === 'innings_summary') {
            setSummaries((previous) => [
              event.summary,
              ...previous.filter((summary) => summary._id !== event.summary?._id)
            ].slice(0, 10));
          } else if (event.type === 'chat' && event.message) {
            setMessages((previous) => mergeMessages(previous, [event.message]));
          }
        } catch (error) {
          console.error('Unable to parse live match event:', error);
        }
      };
      socket.onerror = () => socket.close();
      socket.onclose = () => {
        if (!active || !navigator.onLine) return;
        retry += 1;
        setSocketStatus('reconnecting');
        reconnectTimer = window.setTimeout(connect, Math.min(1500 * (2 ** (retry - 1)), 10000));
      };
    };

    connect();
    return () => {
      active = false;
      window.clearTimeout(reconnectTimer);
      socket?.close(1000, 'Client reconnecting');
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [isOnline]);

  return {
    data,
    isOnline,
    socketStatus,
    loadError,
    loading,
    messages,
    setMessages,
    summaries
  };
}
