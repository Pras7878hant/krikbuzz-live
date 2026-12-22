import React from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

function App() {
  const [health, setHealth] = React.useState('Checking API…');

  React.useEffect(() => {
    fetch('/api/health')
      .then((response) => {
        if (!response.ok) throw new Error('API unavailable');
        return response.json();
      })
      .then(({ status }) => setHealth(status === 'ok' ? 'API is healthy' : 'Unexpected API status'))
      .catch(() => setHealth('API unavailable'));
  }, []);

  return (
    <main className="page bg-zinc-950 text-zinc-100">
      <section className="status-card" aria-labelledby="page-title">
        <div className="brand-mark" aria-hidden="true">K</div>
        <p className="eyebrow">CRICKET, LIVE</p>
        <h1 id="page-title">Krikbuzz Live</h1>
        <p className="description">Your matchday starts here.</p>
        <div className="health" role="status">
          <span className={health === 'API is healthy' ? 'indicator online' : 'indicator'} />
          {health}
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
