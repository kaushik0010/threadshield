import './index.css';
import { StrictMode, useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { 
  QueueItem,
  AnalysisResponse, 
  ModerationAction, 
  ExecutionPayload 
} from '../shared/schemas';

export const App = () => {
  // ==========================================
  // 1. QUEUE & SYSTEM STATE
  // ==========================================
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [queueLoading, setQueueLoading] = useState(true);
  const [queueError, setQueueError] = useState<string | null>(null);

  // ==========================================
  // 2. THE PREDICTIVE CACHE ENGINE
  // ==========================================
  const fetchingLedger = useRef<Set<string>>(new Set());
  const [analysisCache, setAnalysisCache] = useState<Record<string, AnalysisResponse>>({});
  const [analysisErrors, setAnalysisErrors] = useState<Record<string, string>>({});
  
  // ==========================================
  // 3. SAFETY & UNDO BUFFER STATE
  // ==========================================
  const [editedReasons, setEditedReasons] = useState<Record<string, string>>({});
  const [undoToast, setUndoToast] = useState<{ visible: boolean; action: ModerationAction; postId: string } | null>(null);
  const pendingActionRef = useRef<{ 
    postId: string; 
    action: ModerationAction; 
    reason: string; 
    timeoutId: ReturnType<typeof setTimeout> 
  } | null>(null);

  // Active UI State
  const [reasonText, setReasonText] = useState("");
  const [isEditingReason, setIsEditingReason] = useState(false); // Mobile Keyboard Trap Lock
  const [isModerating, setIsModerating] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const currentPost = queueItems[currentIndex];

  // ==========================================
  // 4. QUEUE HYDRATION
  // ==========================================
  useEffect(() => {
    const fetchQueue = async () => {
      try {
        const response = await fetch('/api/queue');
        if (!response.ok) throw new Error("Failed to fetch moderation queue.");
        const data: QueueItem[] = await response.json();
        setQueueItems(data);
      } catch (err: any) {
        setQueueError(err.message);
      } finally {
        setQueueLoading(false);
      }
    };
    void fetchQueue();
  }, []);

  // ==========================================
  // 5. THE LOOKAHEAD PIPELINE
  // ==========================================
  useEffect(() => {
    if (!queueItems.length) return;

    const lookaheadLimit = 2;
    const windowEnd = Math.min(currentIndex + 1 + lookaheadLimit, queueItems.length);
    const postsToFetch = queueItems.slice(currentIndex, windowEnd);

    postsToFetch.forEach((post) => {
      if (fetchingLedger.current.has(post.postId)) return;
      fetchingLedger.current.add(post.postId);

      fetch('/api/analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: post.postId })
      })
      .then(async (res) => {
        if (!res.ok) throw new Error("AI analysis failed.");
        const data = await res.json();
        setAnalysisCache((prev) => ({ ...prev, [post.postId]: data }));
      })
      .catch((err) => {
        setAnalysisErrors((prev) => ({ ...prev, [post.postId]: err.message }));
      });
    });
  }, [currentIndex, queueItems]);

  // ==========================================
  // 6. ACTIVE CARD SYNC & MOBILE UX RESET
  // ==========================================
  useEffect(() => {
    if (!currentPost) return;
    const cachedData = analysisCache[currentPost.postId];
    
    // Lock the keyboard trap whenever a new card slides in
    setIsEditingReason(false);

    if (cachedData) {
      setReasonText(editedReasons[currentPost.postId] ?? cachedData.draftReason ?? "");
    } else {
      setReasonText("");
    }
  }, [currentIndex, currentPost, analysisCache, editedReasons]);

  const handleReasonChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    setReasonText(text);
    if (currentPost) {
      setEditedReasons((prev) => ({ ...prev, [currentPost.postId]: text }));
    }
  };

  // ==========================================
  // 7. BACKGROUND COMMIT ENGINE
  // ==========================================
  const commitPendingAction = async () => {
    if (!pendingActionRef.current) return;
    const payload = { ...pendingActionRef.current };
    pendingActionRef.current = null;
    
    setUndoToast((prev) => prev?.postId === payload.postId ? null : prev);

    try {
      const executePayload: ExecutionPayload = {
        postId: payload.postId,
        action: payload.action,
        ...(payload.action === 'REMOVE' && payload.reason.trim() ? { reason: payload.reason.trim() } : {})
      };

      const response = await fetch('/api/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(executePayload),
      });

      if (!response.ok) throw new Error(`Background execution failed for ${payload.postId}`);
    } catch (err: any) {
      console.error(err);
      setGlobalError("A background action failed to sync with Reddit. Please verify queue state.");
    }
  };

  // ==========================================
  // 8. OPTIMISTIC QUEUE ACTION
  // ==========================================
  const executeAction = (actionType: ModerationAction) => {
    if (!currentPost || isModerating) return;

    if (pendingActionRef.current) {
      clearTimeout(pendingActionRef.current.timeoutId);
      void commitPendingAction();
    }

    const timeoutId = setTimeout(() => {
      void commitPendingAction();
    }, 5000);

    pendingActionRef.current = {
      postId: currentPost.postId,
      action: actionType,
      reason: reasonText,
      timeoutId
    };

    setUndoToast({
      visible: true,
      action: actionType,
      postId: currentPost.postId
    });

    setCurrentIndex((prev) => prev + 1);
  };

  // ==========================================
  // 9. THE UNDO RECALL
  // ==========================================
  const handleUndo = () => {
    if (!pendingActionRef.current) return;
    clearTimeout(pendingActionRef.current.timeoutId);
    pendingActionRef.current = null;
    setUndoToast(null);
    setCurrentIndex((prev) => Math.max(0, prev - 1));
  };


  // ==========================================
  // UI DERIVED STATE
  // ==========================================
  const activeAnalysis = currentPost ? analysisCache[currentPost.postId] : null;
  const activeError = currentPost ? analysisErrors[currentPost.postId] : null;
  const isAiLoading = currentPost && !activeAnalysis && !activeError;

  if (queueLoading) return (<div className="flex flex-col items-center justify-center min-h-screen bg-slate-950 text-slate-400 p-6"><div className="w-8 h-8 border-4 border-red-600 border-t-transparent rounded-full animate-spin mb-4"></div><p className="text-sm font-medium animate-pulse">Fetching Moderation Queue...</p></div>);
  if (queueError) return (<div className="flex flex-col items-center justify-center min-h-screen bg-slate-950 p-6 text-center"><div className="w-12 h-12 bg-red-950/30 text-red-500 rounded-full flex items-center justify-center mb-4 border border-red-500/20"><span className="text-2xl">⚠️</span></div><h1 className="text-slate-100 font-bold mb-2">Queue Hydration Failed</h1><p className="text-sm text-slate-400 mb-6">{queueError}</p></div>);
  
  if (!currentPost) {
    if (pendingActionRef.current) { clearTimeout(pendingActionRef.current.timeoutId); void commitPendingAction(); }
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-950 p-6 text-center animate-in zoom-in-95 duration-500">
        <div className="w-20 h-20 bg-green-500/10 text-green-500 rounded-full flex items-center justify-center mb-6 border border-green-500/20 shadow-lg shadow-green-900/20">
          <svg className="w-10 h-10" fill="none" strokeWidth="2" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7"></path></svg>
        </div>
        <h1 className="text-2xl font-bold text-slate-100 mb-2 tracking-tight">Inbox Zero</h1>
        <p className="text-sm text-slate-400 max-w-xs">You've cleared the moderation queue. Great work keeping the community safe.</p>
      </div>
    );
  }

  // ==========================================
  // MAIN WORKSTATION RENDER
  // ==========================================
  return (
    <div className="flex flex-col min-h-screen bg-slate-950 text-slate-200 font-sans p-4 antialiased relative">
      
      {undoToast && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 w-[90%] max-w-sm bg-slate-800 border border-slate-700 text-white px-4 py-3 rounded-full shadow-2xl flex items-center justify-between z-50 animate-in slide-in-from-top-5 fade-in duration-300">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></span>
            <span className="text-sm font-medium">Post {undoToast.action === 'APPROVE' ? 'Approved' : 'Removed'}</span>
          </div>
          <button onClick={handleUndo} className="text-xs font-bold text-blue-400 uppercase tracking-widest px-3 py-1 hover:bg-slate-700 rounded-full transition-colors active:scale-95">
            Undo
          </button>
        </div>
      )}

      {globalError && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 w-[90%] max-w-sm bg-red-900 border border-red-500 text-white px-4 py-2 rounded-lg shadow-2xl flex items-center justify-center z-40 text-xs text-center">
          {globalError}
        </div>
      )}

      <header className="flex items-center justify-between pb-4 border-b border-slate-800/60 mb-4 shrink-0">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-100 flex items-center gap-2">
            <svg className="w-5 h-5 text-red-500" fill="none" strokeWidth="2" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
            ThreadShield
          </h1>
          <p className="text-[10px] text-slate-500 font-mono mt-0.5 uppercase tracking-widest">{currentPost.postId}</p>
        </div>
        <div className="text-xs font-bold tracking-wider text-slate-400 bg-slate-900 px-3 py-1.5 rounded-full border border-slate-800 shadow-inner">
          {currentIndex + 1} / {queueItems.length}
        </div>
      </header>

      {/* KEYED MAIN WRAPPER: Adding the `key` here forces React to treat each new card as a fresh DOM element, automatically triggering our subtle `animate-in` reset and resetting the scrollbar to the top. */}
      <main key={currentPost.postId} className="flex-1 flex flex-col gap-4 overflow-y-auto pb-6 animate-in fade-in slide-in-from-right-2 duration-200">
        
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-md">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-1">
              <svg className="w-3 h-3 text-orange-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              {currentPost.reportCount} Report{currentPost.reportCount !== 1 ? 's' : ''}
            </span>
            <span className="text-xs font-medium text-slate-400 bg-slate-950 px-2.5 py-1 rounded-md border border-slate-800/50">u/{currentPost.author}</span>
          </div>
          <h2 className="text-base font-bold text-slate-100 mb-2 leading-snug">{currentPost.title}</h2>
          {/* Strict Height Constraint: max-h-40 with overscroll-contain ensures heavy posts don't steal the screen */}
          <p className="text-sm leading-relaxed text-slate-300 bg-slate-950/50 p-3 rounded-lg border border-slate-800/50 max-h-40 overflow-y-auto overscroll-contain">
            {currentPost.body}
          </p>
        </div>

        {isAiLoading && (
          <div className="bg-blue-900/10 border border-blue-500/20 rounded-xl p-4 animate-pulse flex flex-col gap-4">
            <div className="flex justify-between items-center"><div className="h-3 bg-blue-500/20 rounded w-24"></div><div className="h-5 bg-blue-500/20 rounded-full w-20"></div></div>
            <div className="space-y-2"><div className="h-3 bg-slate-800 rounded w-full"></div><div className="h-3 bg-slate-800 rounded w-5/6"></div></div>
            <div className="h-16 bg-slate-950/50 rounded-lg w-full mt-2"></div>
          </div>
        )}

        {activeAnalysis && (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-md flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-slate-800/60 pb-3">
              <h2 className="text-xs font-bold text-blue-400/80 uppercase tracking-widest flex items-center gap-1.5">
                <svg className="w-4 h-4" fill="none" strokeWidth="2" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z"></path></svg>
                AI Reasoning
              </h2>
              <div className={`px-2.5 py-1 rounded-md text-[10px] font-bold tracking-widest border ${
                activeAnalysis.riskLevel === 'HIGH' ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-orange-500/10 border-orange-500/20 text-orange-400'
              }`}>
                {activeAnalysis.riskLevel} RISK
              </div>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed font-medium">{activeAnalysis.summary}</p>
            <div className="bg-slate-950/50 p-3 rounded-lg border border-slate-800/50">
               <ul className="space-y-1.5">
                {activeAnalysis.flags.map((flag, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-xs text-slate-400">
                    <span className="text-orange-500 mt-0.5">•</span> {flag}
                  </li>
                ))}
              </ul>
            </div>
            
            {/* The Keyboard Trap Fix: Read-only visual block until "Edit" is tapped */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Draft Removal Reason</label>
                {!isEditingReason && (
                  <button 
                    onClick={() => setIsEditingReason(true)}
                    disabled={isModerating}
                    className="text-[10px] font-bold text-blue-400 uppercase tracking-widest px-2 py-0.5 rounded hover:bg-slate-800 transition-colors disabled:opacity-50"
                  >
                    ✏️ Edit
                  </button>
                )}
              </div>
              
              {isEditingReason ? (
                <textarea 
                  autoFocus
                  value={reasonText}
                  onChange={handleReasonChange}
                  disabled={isModerating}
                  className="w-full h-20 bg-slate-950 border border-blue-500/50 rounded-lg p-3 text-sm text-slate-300 focus:outline-none focus:ring-1 focus:ring-blue-500/50 resize-none transition-colors disabled:opacity-50 animate-in fade-in duration-200"
                />
              ) : (
                <div 
                  onClick={() => !isModerating && setIsEditingReason(true)}
                  className="w-full h-20 bg-slate-950/50 border border-slate-800 rounded-lg p-3 text-sm text-slate-400 overflow-y-auto cursor-text hover:border-slate-700 transition-colors"
                >
                  {reasonText || <span className="italic text-slate-600">No removal reason provided...</span>}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <footer className="mt-auto pt-3 border-t border-slate-800/60 flex items-center gap-3 shrink-0 bg-slate-950">
        <button 
          onClick={() => executeAction('APPROVE')}
          disabled={isModerating || isAiLoading}
          className="flex-1 py-3.5 text-sm font-bold rounded-xl bg-slate-900 text-slate-300 border border-slate-700 disabled:opacity-50 hover:bg-slate-800 transition-colors active:scale-[0.98]"
        >
          Approve
        </button>
        <button 
          onClick={() => executeAction('REMOVE')}
          disabled={isModerating || isAiLoading}
          className="flex-1 py-3.5 text-sm font-bold rounded-xl bg-red-600 text-white hover:bg-red-500 shadow-lg shadow-red-900/20 disabled:opacity-50 transition-colors flex items-center justify-center gap-2 active:scale-[0.98]"
        >
          Remove Post
        </button>
      </footer>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);