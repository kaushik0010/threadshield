import './index.css';
import { context, requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

export const Splash = () => {
  return (
    <div className="flex flex-col justify-center items-center min-h-screen bg-slate-950 p-4 antialiased">
      
      {/* Central Branding Card */}
      <div className="flex flex-col items-center p-8 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl max-w-sm w-full text-center">
        
        {/* Shield Icon */}
        <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mb-4 border border-red-500/20">
          <svg className="w-8 h-8 text-red-500" fill="none" strokeWidth="2" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
          </svg>
        </div>

        {/* Title */}
        <h1 className="text-2xl font-bold tracking-tight text-slate-100 mb-2">
          ThreadShield
        </h1>
        <p className="text-sm text-slate-400 mb-8">
          AI Moderation Copilot for {context.subredditName || 'this community'}
        </p>

        {/* 
          THE FIX: Notice we changed 'game' to 'app' here so it matches devvit.json 
        */}
        <button
          className="w-full flex items-center justify-center bg-red-600 text-white font-medium py-3 rounded-lg cursor-pointer transition-colors hover:bg-red-500 shadow-lg shadow-red-900/20"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'app')}
        >
          Launch Copilot
        </button>
        
      </div>
      
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);