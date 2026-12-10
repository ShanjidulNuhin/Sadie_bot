import React, { useEffect, useRef, useState } from 'react';

export default function BrowserViewport({ browser, activity, onDirectClick }) {
  const frameRef = useRef(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    if (!frameRef.current) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setScale(entry.contentRect.width / 960);
      }
    });
    obs.observe(frameRef.current);
    return () => obs.disconnect();
  }, []);

  if (!browser) return null;

  const { tabs, activeTabId, activeTab, cursor, cursorTrail = [], focusedField, pageData } = browser;
  const url = activeTab?.url || 'browser://search';

  const clickElement = (id) => {
    if (onDirectClick) onDirectClick(id);
  };

  return (
    <div className="browser-frame" ref={frameRef}>
      <div className="browser-scale-layer" style={{ transform: `scale(${scale})` }}>
        {/* Tab Bar */}
        <div className="vb-tabs">
          {tabs.map((t) => (
            <div
              key={t.id}
              className={`vb-tab ${t.id === activeTabId ? 'active' : ''}`}
              onClick={() => clickElement(`tab:${t.id}`)}
            >
              {t.title}
            </div>
          ))}
        </div>

        {/* Address Bar */}
        <div className="vb-address-bar">
          <span style={{ fontWeight: 700, color: '#4f46e5' }}>●</span>
          <div className="vb-url-pill">{url}</div>
          <span style={{ fontSize: 11, color: '#64748b' }}>
            {activity === 'reading'
              ? 'Reading page...'
              : activity === 'typing'
              ? 'Typing naturally...'
              : activity === 'moving_mouse'
              ? 'Aiming cursor...'
              : activity === 'resting' || activity === 'sleeping'
              ? 'Away from keyboard'
              : 'Ready'}
          </span>
        </div>

        {/* Page Body */}
        <div className="vb-page">
          {url === 'browser://search' && (
            <div style={{ padding: '32px 160px' }}>
              <h2 style={{ margin: '0 0 16px 0', fontSize: 22, color: '#1e293b' }}>
                Nova Web Search
              </h2>
              <div style={{ display: 'flex', gap: 12, marginBottom: 24 }}>
                <div
                  className={`vb-input ${focusedField === 'searchInput' ? 'focused' : ''}`}
                  style={{ width: 510, height: 42 }}
                  onClick={() => clickElement('searchInput')}
                >
                  {pageData.searchQuery || (
                    <span style={{ color: '#94a3b8' }}>Search knowledge base or any topic...</span>
                  )}
                  {focusedField === 'searchInput' && <span style={{ color: '#4f46e5' }}>|</span>}
                </div>
                <div
                  className="vb-btn"
                  style={{ width: 118, height: 42 }}
                  onClick={() => clickElement('searchBtn')}
                >
                  Search
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {(pageData.searchResults || []).slice(0, 4).map((res) => (
                  <div
                    key={res.id}
                    onClick={() => clickElement(`result:${res.id}`)}
                    style={{
                      height: 66,
                      padding: '10px 14px',
                      borderRadius: 10,
                      border: cursor.hoveringId === `result:${res.id}` ? '1px solid #6366f1' : '1px solid #e2e8f0',
                      background: cursor.hoveringId === `result:${res.id}` ? '#f5f3ff' : '#f8fafc',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontSize: 11, color: '#059669' }}>{res.domain}</div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: '#3730a3' }}>{res.title}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {url.startsWith('browser://article/') && pageData.activeArticle && (
            <div style={{ padding: '16px 72px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
                <div
                  className="vb-btn secondary"
                  style={{ width: 145, height: 34 }}
                  onClick={() => clickElement('backToSearch')}
                >
                  ← Back to Search
                </div>
                <div
                  className="vb-btn"
                  style={{ width: 205, height: 34 }}
                  onClick={() => clickElement('saveToNotesBtn')}
                >
                  Copy Summary to Notes
                </div>
              </div>
              <div style={{ fontSize: 12, color: '#059669', marginBottom: 4 }}>
                {pageData.activeArticle.domain}
              </div>
              <h2 style={{ margin: '0 0 10px 0', fontSize: 22, color: '#0f172a' }}>
                {pageData.activeArticle.title}
              </h2>
              <p style={{ fontSize: 14, fontWeight: 600, color: '#334155', background: '#f1f5f9', padding: 12, borderRadius: 8 }}>
                {pageData.activeArticle.summary}
              </p>
              {pageData.activeArticle.paragraphs.map((p, idx) => (
                <p key={idx} style={{ fontSize: 14, lineHeight: 1.65, color: '#334155' }}>
                  {p}
                </p>
              ))}
            </div>
          )}

          {url === 'browser://notes' && (
            <div style={{ display: 'flex', height: '100%' }}>
              <div style={{ width: 290, borderRight: '1px solid #e2e8f0', padding: 16, background: '#f8fafc', overflowY: 'auto' }}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10, color: '#334155' }}>
                  Saved Notes ({(pageData.notes || []).length})
                </div>
                {(pageData.notes || []).map((n) => (
                  <div
                    key={n.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      background: '#fff',
                      border: '1px solid #e2e8f0',
                      marginBottom: 8,
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 12, color: '#1e293b' }}>{n.title}</div>
                    <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{n.body}</div>
                  </div>
                ))}
              </div>
              <div style={{ flex: 1, padding: '32px 30px' }}>
                <div
                  className={`vb-input ${focusedField === 'noteTitle' ? 'focused' : ''}`}
                  style={{ width: 560, height: 40, marginBottom: 16, fontWeight: 700 }}
                  onClick={() => clickElement('noteTitle')}
                >
                  {pageData.noteDraft?.title || <span style={{ color: '#94a3b8' }}>Note title...</span>}
                </div>
                <div
                  className={`vb-input ${focusedField === 'noteBody' ? 'focused' : ''}`}
                  style={{ width: 560, height: 240, alignItems: 'flex-start', paddingTop: 12, whiteSpace: 'pre-wrap' }}
                  onClick={() => clickElement('noteBody')}
                >
                  {pageData.noteDraft?.body || <span style={{ color: '#94a3b8' }}>Write or summarize findings here...</span>}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', width: 560, marginTop: 16 }}>
                  <div
                    className="vb-btn"
                    style={{ width: 140, height: 40 }}
                    onClick={() => clickElement('saveNoteBtn')}
                  >
                    Save Note
                  </div>
                </div>
              </div>
            </div>
          )}

          {url === 'browser://tasks' && (
            <div style={{ padding: '44px 140px' }}>
              <div style={{ display: 'flex', gap: 14, marginBottom: 28 }}>
                <div
                  className={`vb-input ${focusedField === 'taskInput' ? 'focused' : ''}`}
                  style={{ width: 530, height: 42 }}
                  onClick={() => clickElement('taskInput')}
                >
                  {pageData.taskDraft || <span style={{ color: '#94a3b8' }}>Add a new personal task...</span>}
                </div>
                <div
                  className="vb-btn"
                  style={{ width: 136, height: 42 }}
                  onClick={() => clickElement('addTaskBtn')}
                >
                  Add Task
                </div>
              </div>
              {(pageData.tasks || []).slice(0, 6).map((t) => (
                <div
                  key={t.id}
                  onClick={() => clickElement(`toggleTask:${t.id}`)}
                  style={{
                    height: 42,
                    marginBottom: 10,
                    padding: '0 14px',
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    background: t.done ? '#f0fdf4' : '#f8fafc',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    cursor: 'pointer',
                    textDecoration: t.done ? 'line-through' : 'none',
                    color: t.done ? '#64748b' : '#0f172a',
                    fontSize: 14,
                  }}
                >
                  <span>{t.done ? '☑' : '☐'}</span>
                  <span>{t.text}</span>
                </div>
              ))}
            </div>
          )}

          {url === 'browser://journal' && (
            <div style={{ padding: '40px 140px' }}>
              <div
                className={`vb-input ${focusedField === 'journalInput' ? 'focused' : ''}`}
                style={{ width: 680, height: 120, alignItems: 'flex-start', paddingTop: 12 }}
                onClick={() => clickElement('journalInput')}
              >
                {pageData.journalDraft || <span style={{ color: '#94a3b8' }}>How am I feeling right now?</span>}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', width: 680, marginTop: 14, marginBottom: 20 }}>
                <div
                  className="vb-btn"
                  style={{ width: 160, height: 38 }}
                  onClick={() => clickElement('saveJournalBtn')}
                >
                  Post Reflection
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(pageData.journal || []).slice(0, 3).map((j) => (
                  <div key={j.id} style={{ padding: 10, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 13 }}>
                    <strong style={{ color: '#4f46e5', textTransform: 'capitalize' }}>[{j.mood}]</strong> {j.text}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Cursor Trail SVG */}
        <svg
          width="960"
          height="560"
          style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none', zIndex: 30 }}
        >
          {cursorTrail.length > 1 && (
            <polyline
              fill="none"
              stroke="rgba(99, 102, 241, 0.35)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={cursorTrail.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}
        </svg>

        {/* Click Ripple */}
        {cursor.clicking && (
          <div className="cursor-ripple" style={{ left: cursor.x, top: cursor.y }} />
        )}

        {/* Human Mouse Cursor */}
        <div className="human-cursor" style={{ left: cursor.x, top: cursor.y }}>
          <svg width="24" height="24" viewBox="0 0 24 24">
            <path
              d="M4 2 L19 13 L12 14.5 L15.5 21 L12.5 22 L9 15.5 L4 19 Z"
              fill="#111827"
              stroke="#ffffff"
              strokeWidth="1.6"
            />
          </svg>
        </div>
      </div>
    </div>
  );
}
