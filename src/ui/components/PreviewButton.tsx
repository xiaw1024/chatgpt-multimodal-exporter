import { useState } from 'preact/hooks';
import { toast } from 'sonner';
import { convId, projectId } from '../../utils';
import { Cred } from '../../cred';
import { fetchConversation } from '../../api';
import { generateHTML } from '../../htmlGenerator';

interface PreviewButtonProps {
    refreshCredStatus: () => Promise<void>;
    onDataFetched?: (data: any) => void;
}

export function PreviewButton({ refreshCredStatus, onDataFetched }: PreviewButtonProps) {
    const [busy, setBusy] = useState(false);
    const [title, setTitle] = useState('预览当前对话');

    const handlePreview = async () => {
        const id = convId();
        const pid = projectId();
        if (!id) {
            toast.error('未检测到会话 ID，请在具体对话页面使用（URL 中应包含 /c/xxxx）。');
            return;
        }

        setBusy(true);
        setTitle('生成预览中…');

        try {
            await refreshCredStatus();
            if (!Cred.token) throw new Error('没有有效的 accessToken');

            const data = await fetchConversation(id, pid || undefined);
            if (onDataFetched) onDataFetched(data);

            const html = generateHTML(data, []);

            const win = window.open('', '_blank');
            if (win) {
                win.document.open();
                win.document.write(html);
                win.document.close();
                setTitle('预览当前对话');
                toast.success('预览已打开');
            } else {
                throw new Error('无法打开新窗口，请检查拦截设置');
            }

        } catch (e: any) {
            console.error('[ChatGPT-Multimodal-Exporter] 预览失败：', e);
            toast.error('预览失败: ' + (e && e.message ? e.message : e));
            setTitle('预览失败 ❌（点击重试）');
        } finally {
            setBusy(false);
        }
    };

    return (
        <button
            id="cgptx-mini-btn"
            className="cgptx-mini-btn"
            title={title}
            onClick={handlePreview}
            disabled={busy}
        >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
            </svg>
        </button>
    );
}
