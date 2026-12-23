import { useEffect, useRef, useState } from 'react';
import { requestApi } from './api.js';

const storagePrefix = 'krikbuzz-live.match.';

function storageKey(matchId) {
  return `${storagePrefix}${matchId}.v1`;
}

function blankData(matchId = 'demo') {
  return {
    matchId,
    match: null,
    balls: [],
    lastSeq: 0,
    leaderboard: [],
    lastSyncedAt: null
  };
}

function readCachedData(matchId) {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(matchId)) || 'null');
    if (!stored || typeof stored !== 'object') return blankData(matchId);
    return {
      ...blankData(matchId),
      ...stored,
      matchId,
      balls: Array.isArray(stored.balls) ? stored.balls.slice(-100) : [],
      leaderboard: Array.isArray(stored.leaderboard) ? stored.leaderboard : [],
      lastSeq: Number.isSafeInteger(stored.lastSeq) ? stored.lastSeq : 0
    };
  } catch {
    return blankData(matchId);
  }
}

function mergeBalls(existing, incoming) {
  const bySeq = new Map(existing.map((ball) => [Number(ball.seq), ball]));
  for (const ball of incoming) {
    const seq = Number(ball.seq);
    if (Number.isSafeInteger(seq)) bySeq.set(seq, { ...bySeq.get(seq), ...ball, seq });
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

function applyBalls(previous, incoming) {
  const sortedIncoming = [...incoming].sort((a, b) => Number(a.seq) - Number(b.seq));
  const newest = sortedIncoming.reduce((latest, ball) => (
    Number.isSafeInteger(Number(ball.seq))
      && Number(ball.seq) > previous.lastSeq
      && (!latest || Number(ball.seq) > Number(latest.seq))
      ? ball
      : latest
  ), null);
  const balls = mergeBalls(previous.balls, sortedIncoming);
  if (!newest) return { ...previous, balls };

  const seq = Number(newest.seq);
  const snapshot = newest.scoreSnapshot || {};
  const currentMatch = previous.match;
  const match = currentMatch
    ? {
      ...currentMatch,
      lastSeq: Math.max(Number(currentMatch.lastSeq || 0), seq),
      currentInnings: Number(newest.innings || currentMatch.currentInnings),
      scorecard: {
        ...currentMatch.scorecard,
        ...(newest.scorecardSnapshot || {}),
        runs: Number(snapshot.runs ?? currentMatch.scorecard?.runs ?? 0),
        wickets: Number(snapshot.wickets ?? currentMatch.scorecard?.wickets ?? 0),
        legalBalls: Number(snapshot.legalBalls ?? currentMatch.scorecard?.legalBalls ?? 0),
        overs: formatOvers(Number(snapshot.legalBalls ?? currentMatch.scorecard?.legalBalls ?? 0)),
        runRate: Number(snapshot.runRate ?? currentMatch.scorecard?.runRate ?? 0)
      }
    }
    : currentMatch;

  return {
    ...previous,
    match,
    balls,
    lastSeq: seq,
    lastSyncedAt: new Date().toISOString()
  };
}

function applyCommentary(previous, event) {
  return {
    ...previous,
    balls: previous.balls.map((ball) => (
      Number(ball.seq) === Number(event.seq)
        ? {
          ...ball,
          commentary: event.commentary,
          commentarySource: event.commentarySource || 'fallback'
        }
        : ball
    ))
  };
}

export function useMatchData() {
  const [selectedMatchId, setSelectedMatchId] = useState('demo');
  const [matches, setMatches] = useState([]);
  const [data, setData] = useState(() => readCachedData('demo'));
  const [summaries, setSummaries] = useState([]);
  const [messages, setMessages] = useState([]);
  const [syncedMatchId, setSyncedMatchId] = useState(null);
  const [isOnline, setIsOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine
  );
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const lastAppliedSeqRef = useRef(data.lastSeq);
  const pendingBallsRef = useRef([]);
  const pendingBallsTimerRef = useRef(null);
  const socketRef = useRef(null);

  function flushPendingBalls() {
    if (pendingBallsTimerRef.current !== null) {
      window.clearTimeout(pendingBallsTimerRef.current);
      pendingBallsTimerRef.current = null;
    }
    const pending = pendingBallsRef.current;
    if (!pending.length) return;
    pendingBallsRef.current = [];
    setData((previous) => applyBalls(previous, pending));
  }

  useEffect(() => {
    const cached = readCachedData(selectedMatchId);
    if (pendingBallsTimerRef.current !== null) {
      window.clearTimeout(pendingBallsTimerRef.current);
      pendingBallsTimerRef.current = null;
    }
    pendingBallsRef.current = [];
    lastAppliedSeqRef.current = cached.lastSeq;
    setSyncedMatchId(null);
    setData(cached);
    setSummaries([]);
    setMessages([]);
    setLoadError('');
  }, [selectedMatchId]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(data.matchId), JSON.stringify({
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
    const matchId = encodeURIComponent(selectedMatchId);
    (async () => {
      let matchesResult;
      try {
        matchesResult = { status: 'fulfilled', value: await requestApi('/api/matches') };
      } catch (reason) {
        matchesResult = { status: 'rejected', reason };
      }
      if (!active) return;

      let currentMatch = null;
      if (matchesResult.status === 'fulfilled') {
        const availableMatches = matchesResult.value.matches || [];
        setMatches(availableMatches);
        currentMatch = availableMatches.find(
          (item) => item.id === selectedMatchId || item._id === selectedMatchId
        );
        if (currentMatch) {
          setData((previous) => {
            if (previous.matchId !== selectedMatchId) return previous;
            const scorecard = Number(currentMatch.lastSeq || 0) < previous.lastSeq
              ? previous.match?.scorecard
              : currentMatch.scorecard;
            return {
              ...previous,
              match: { ...currentMatch, scorecard: scorecard || currentMatch.scorecard },
              lastSyncedAt: new Date().toISOString()
            };
          });
        }
      }

      const snapshotSeq = Number(currentMatch?.lastSeq);
      const cursor = Number.isSafeInteger(snapshotSeq)
        ? Math.max(0, snapshotSeq - 100)
        : Math.max(0, lastAppliedSeqRef.current - 100);
      const results = await Promise.allSettled([
        requestApi(`/api/matches/${matchId}/balls?since=${cursor}`),
        requestApi(`/api/matches/${matchId}/leaderboard`),
        requestApi(`/api/matches/${matchId}/summaries`),
        requestApi(`/api/matches/${matchId}/chat`)
      ]);
      if (!active) return;
      const [ballsResult, leaderboardResult, summariesResult, chatResult] = results;
      if (ballsResult.status === 'fulfilled') {
        const incoming = ballsResult.value.balls || [];
        const latestSeq = incoming.reduce(
          (max, ball) => Math.max(max, Number(ball.seq) || 0),
          0
        );
        lastAppliedSeqRef.current = Math.max(
          Number.isSafeInteger(snapshotSeq) ? snapshotSeq : 0,
          latestSeq
        );
        setData((previous) => applyBalls(previous, incoming));
      } else if (Number.isSafeInteger(snapshotSeq)) {
        lastAppliedSeqRef.current = snapshotSeq;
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
      setSyncedMatchId(selectedMatchId);
    })().catch((error) => {
      if (!active) return;
      console.error('Unable to synchronize live match data:', error);
      setLoadError('Live match data is unavailable. Showing your last saved snapshot.');
      setLoading(false);
      setSyncedMatchId(selectedMatchId);
    });

    return () => {
      active = false;
    };
  }, [isOnline, selectedMatchId]);

  useEffect(() => {
    if (!isOnline) {
      socketRef.current?.close();
      socketRef.current = null;
      setSocketStatus('offline');
      return undefined;
    }
    if (syncedMatchId !== selectedMatchId) {
      setSocketStatus('connecting');
      return undefined;
    }

    let active = true;
    let reconnectTimer;
    let retry = 0;
    let socket;

    const connect = () => {
      if (!active || !navigator.onLine) return;
      const cursor = lastAppliedSeqRef.current;
      setSocketStatus(retry === 0 ? 'connecting' : 'reconnecting');
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(
        `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(selectedMatchId)}&since=${cursor}`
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
            if (event.matchId && event.matchId !== selectedMatchId) return;
            const seq = Number(event.seq);
            if (!Number.isSafeInteger(seq) || seq <= lastAppliedSeqRef.current) return;
            lastAppliedSeqRef.current = seq;
            pendingBallsRef.current.push(event);
            if (pendingBallsTimerRef.current === null) {
              pendingBallsTimerRef.current = window.setTimeout(flushPendingBalls, 80);
            }
          } else if (event.type === 'commentary') {
            flushPendingBalls();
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
      flushPendingBalls();
      socket?.close(1000, 'Client reconnecting');
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [isOnline, selectedMatchId, syncedMatchId]);

  return {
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
  };
}
