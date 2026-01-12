import { useEffect, useRef } from 'preact/hooks';
import { getRootHandle, startAutoSaveLoop } from '../../autoSave';
import { Cred } from '../../cred';
import { useCredentialStatus } from '../hooks/useCredentialStatus';
import { useAutoSave } from '../hooks/useAutoSave';
import { StatusPanel } from './StatusPanel';
import { ExportJsonButton } from './ExportJsonButton';
import { DownloadFilesButton } from './DownloadFilesButton';
import { ActionButtons } from './ActionButtons';
import { Conversation } from '../../types';
import { useState } from 'preact/hooks';
import { LocalHistoryExplorer } from './LocalHistoryExplorer';

export function FloatingEntry() {
  const { status, refreshCredStatus } = useCredentialStatus();
  // Use new hook
  const autoSaveState = useAutoSave();
  const [showExplorer, setShowExplorer] = useState(false);

  // Shared cache for conversation data to optimize fetches between buttons
  const lastConvData = useRef<Conversation | null>(null);

  const updateCache = (data: Conversation) => {
    lastConvData.current = data;
  };

  useEffect(() => {
    // Auto-start loop if handle exists
    // Auto-start loop if handle exists and enabled
    getRootHandle().then(async (h) => {
      if (h) {
         // Check explicit setting
         const storedEnabled = localStorage.getItem('chatgpt_exporter_autosave_enabled');
         // Default to true if not set (legacy behavior compatibility)
         const isEnabled = storedEnabled === null || storedEnabled === 'true';

         if (!isEnabled) {
             console.log('AutoSave is disabled by user setting.');
             return;
         }

        // Wait for credentials before starting the loop
        const credReady = await Cred.ensureReady();
        if (credReady) {
            // Note: startAutoSaveLoop is now safe to call multiple times (idempotent init)
            startAutoSaveLoop();
        } else {
          console.warn('AutoSave not started: User credentials not ready');
        }
      }
    });
    // Removed subscribeStatus, useAutoSave handles it via signals
  }, []);

  const isOk = status.hasToken && status.hasAcc;

  return (
    <div className="cgptx-mini-wrap">
      <StatusPanel status={status} isOk={isOk} />
      <div className="cgptx-mini-btn-row">
        <ExportJsonButton
          refreshCredStatus={refreshCredStatus}
          onDataFetched={updateCache}
        />
        <DownloadFilesButton
          refreshCredStatus={refreshCredStatus}
          cachedData={lastConvData.current}
          onDataFetched={updateCache}
        />
        <button
          id="cgptx-mini-btn"
          className="cgptx-mini-btn"
          title="预览本地历史"
          onClick={() => setShowExplorer(true)}
        >
             <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
            </svg>
        </button>
        <ActionButtons autoSaveState={autoSaveState} />
      </div>
      {showExplorer && <LocalHistoryExplorer onClose={() => setShowExplorer(false)} />}
    </div>
  );
}
