import React, { useEffect, useRef, useState } from 'react';

export default function BrowserViewport({ browser, activity, onDirectClick, onImageClick }) {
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
            <div style={{ padding: '20px 100px', overflowY: 'auto', height: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                <h2 style={{ margin: 0, fontSize: 20, color: '#1e293b' }}>
                  Nova Research & Web Search
                </h2>
                <span style={{ fontSize: 11, color: '#64748b' }}>
                  {pageData.researchStatus || 'OpenAlex · Semantic Scholar · arXiv · Google Scholar'}
                </span>
              </div>

              <div style={{ display: 'flex', gap: 12, marginBottom: 10 }}>
                <div
                  className={`vb-input ${focusedField === 'searchInput' ? 'focused' : ''}`}
                  style={{ width: 560, height: 40 }}
                  onClick={() => clickElement('searchInput')}
                >
                  {pageData.searchQuery || (
                    <span style={{ color: '#94a3b8' }}>Enter research topic (e.g. diabetic retinopathy, LLM agents)...</span>
                  )}
                  {focusedField === 'searchInput' && <span style={{ color: '#4f46e5' }}>|</span>}
                </div>
                <div
                  className="vb-btn"
                  style={{ width: 130, height: 40 }}
                  onClick={() => clickElement('searchBtn')}
                >
                  Search Papers
                </div>
              </div>

              {/* Direct Links to Popular Research Websites */}
              {Array.isArray(pageData.portalLinks) && pageData.portalLinks.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12, alignItems: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#475569' }}>Search directly on:</span>
                  {pageData.portalLinks.map((portal) => (
                    <a
                      key={portal.name}
                      href={portal.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        fontSize: 11,
                        padding: '3px 8px',
                        borderRadius: 999,
                        background: '#eef2ff',
                        color: '#3730a3',
                        border: '1px solid #c7d2fe',
                        textDecoration: 'none',
                        fontWeight: 600,
                      }}
                    >
                      {portal.name} ↗
                    </a>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                {(pageData.searchResults || []).slice(0, 10).map((res) => (
                  <div
                    key={res.id}
                    onClick={() => clickElement(`result:${res.id}`)}
                    style={{
                      padding: '9px 13px',
                      borderRadius: 10,
                      border: cursor.hoveringId === `result:${res.id}` ? '1px solid #6366f1' : '1px solid #e2e8f0',
                      background: cursor.hoveringId === `result:${res.id}` ? '#f5f3ff' : '#f8fafc',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 11, color: '#059669', fontWeight: 600 }}>
                        {res.domain || res.source}
                        {res.year ? ` · ${res.year}` : ''}
                        {typeof res.citations === 'number' ? ` · ${res.citations} citations` : ''}
                      </span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {res.url && !res.imageUrl && (
                          <a
                            href={res.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            style={{ fontSize: 11, color: '#4f46e5', fontWeight: 600, textDecoration: 'none' }}
                          >
                            Open Paper ↗
                          </a>
                        )}
                        {res.scholarUrl && !res.imageUrl && (
                          <a
                            href={res.scholarUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            style={{ fontSize: 11, color: '#0284c7', fontWeight: 600, textDecoration: 'none' }}
                          >
                            Google Scholar ↗
                          </a>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 3 }}>
                      {res.imageUrl && (
                        <img
                          src={res.imageUrl}
                          alt={res.title}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onImageClick) {
                              onImageClick({
                                url: res.fullImageUrl || res.imageUrl,
                                thumbUrl: res.imageUrl,
                                title: res.title,
                                source: res.source,
                              });
                            }
                          }}
                          style={{
                            width: 78,
                            height: 54,
                            objectFit: 'cover',
                            borderRadius: 6,
                            border: '1px solid #cbd5e1',
                            cursor: 'zoom-in',
                            flexShrink: 0,
                          }}
                        />
                      )}
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: '#3730a3' }}>
                          {res.title}
                        </div>
                        {res.datasetUsed && (
                          <div style={{ fontSize: 11, color: '#475569', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            <strong>Dataset:</strong> {res.datasetUsed} · <strong>Accuracy:</strong> {res.accuracy}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {url.startsWith('browser://article/') && pageData.activeArticle && (
            <div style={{ padding: '14px 60px', overflowY: 'auto', height: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8 }}>
                <div
                  className="vb-btn secondary"
                  style={{ width: 145, height: 34 }}
                  onClick={() => clickElement('backToSearch')}
                >
                  ← Back to Search
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {pageData.activeArticle.url && (
                    <a
                      href={pageData.activeArticle.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        padding: '6px 12px',
                        borderRadius: 8,
                        background: '#eef2ff',
                        color: '#3730a3',
                        fontWeight: 600,
                        fontSize: 12,
                        textDecoration: 'none',
                      }}
                    >
                      Open Paper Site ↗
                    </a>
                  )}
                  {pageData.activeArticle.scholarUrl && (
                    <a
                      href={pageData.activeArticle.scholarUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        padding: '6px 12px',
                        borderRadius: 8,
                        background: '#e0f2fe',
                        color: '#0369a1',
                        fontWeight: 600,
                        fontSize: 12,
                        textDecoration: 'none',
                      }}
                    >
                      Google Scholar ↗
                    </a>
                  )}
                  <div
                    className="vb-btn"
                    style={{ width: 205, height: 34 }}
                    onClick={() => clickElement('saveToNotesBtn')}
                  >
                    Save Structured Note
                  </div>
                </div>
              </div>
              <div style={{ fontSize: 12, color: '#059669', marginBottom: 4 }}>
                {pageData.activeArticle.venue || pageData.activeArticle.domain}
                {pageData.activeArticle.year ? ` (${pageData.activeArticle.year})` : ''}
                {pageData.activeArticle.authors?.length ? ` · ${pageData.activeArticle.authors.join(', ')}` : ''}
              </div>
              <h2 style={{ margin: '0 0 10px 0', fontSize: 19, color: '#0f172a' }}>
                {pageData.activeArticle.title}
              </h2>

              {pageData.activeArticle.datasetUsed && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10, background: '#eef2ff', padding: 10, borderRadius: 8, fontSize: 12, color: '#1e293b' }}>
                  <div><strong>Dataset Used:</strong> {pageData.activeArticle.datasetUsed}</div>
                  <div><strong>Accuracy / Metrics:</strong> {pageData.activeArticle.accuracy}</div>
                  <div><strong>Methodology:</strong> {pageData.activeArticle.methodology}</div>
                  <div><strong>Research Gap:</strong> {pageData.activeArticle.researchGap}</div>
                </div>
              )}

              <p style={{ fontSize: 13, fontWeight: 500, color: '#334155', background: '#f1f5f9', padding: 10, borderRadius: 8 }}>
                {pageData.activeArticle.summary}
              </p>
              {(pageData.activeArticle.paragraphs || []).slice(0, 2).map((p, idx) => (
                <p key={idx} style={{ fontSize: 13, lineHeight: 1.55, color: '#334155' }}>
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
