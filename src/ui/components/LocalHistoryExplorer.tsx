import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { getRootHandle, readFile } from '../../fileSystem';
import { Cred } from '../../cred';
import { generateHTML } from '../../htmlGenerator';

interface LocalHistoryExplorerProps {
    onClose: () => void;
}

interface TreeItem {
    name: string;
    path: string;
    kind: 'directory' | 'file';
    handle: FileSystemHandle;
    children?: TreeItem[];
    isOpen?: boolean;
    title?: string;
    updateTime?: number;
}

export function LocalHistoryExplorer({ onClose }: LocalHistoryExplorerProps) {
    const rootItem = useSignal<TreeItem | null>(null);
    const selectedItem = useSignal<TreeItem | null>(null);
    const previewContent = useSignal<string>('');
    const loading = useSignal(true);
    const error = useSignal<string | null>(null);
    const activeBlobUrls = useSignal<string[]>([]);

    // Cleanup Blob URLs on unmount or selection change
    useEffect(() => {
        return () => {
            activeBlobUrls.value.forEach(url => URL.revokeObjectURL(url));
            activeBlobUrls.value = [];
        };
    }, []);

    // Initial load
    useEffect(() => {
        loadFileSystem();
    }, []);

    const loadFileSystem = async () => {
        try {
            const root = await getRootHandle();
            if (!root) {
                throw new Error('未配置自动保存目录，请先在“自动保存”设置中配置目录。');
            }

            // Check if user is logged in to find their folder
            if (!Cred.userLabel) {
                 // Try to guess or show all?
                 // For now, let's show the root content, but we expect a user folder.
            }

            const userFolder = Cred.userLabel ? await tryGetDirectory(root, Cred.userLabel) : null;

            if (!userFolder) {
                throw new Error(`未找到当前用户 (${Cred.userLabel || 'unknown'}) 的存档目录。请确保已开启自动保存。`);
            }

            const tree = await buildTree(userFolder, Cred.userLabel || 'Root');
            rootItem.value = tree;
            loading.value = false;
        } catch (e: any) {
            console.error('Failed to load file system', e);
            error.value = e.message || String(e);
            loading.value = false;
        }
    };

    const tryGetDirectory = async (parent: FileSystemDirectoryHandle, name: string) => {
        try {
            // @ts-ignore
            return await parent.getDirectoryHandle(name);
        } catch (e) {
            return null;
        }
    };

    const buildTree = async (dirHandle: FileSystemDirectoryHandle, path: string): Promise<TreeItem> => {
        const item: TreeItem = {
            name: dirHandle.name,
            path: path,
            kind: 'directory',
            handle: dirHandle,
            children: [],
            isOpen: true // Open root by default
        };

        const children: TreeItem[] = [];
        // @ts-ignore
        for await (const [name, handle] of dirHandle.entries()) {
            if (handle.kind === 'directory') {
                if (name === 'attachments') continue; // Skip attachments folder in tree

                // For conversation folders, try to read metadata
                let title = name;
                let updateTime = 0;

                try {
                     // Check if it has conversation.json or metadata.json
                     // @ts-ignore
                     const metaHandle = await handle.getFileHandle('metadata.json').catch(() => null);
                     if (metaHandle) {
                         const file = await metaHandle.getFile();
                         const text = await file.text();
                         const meta = JSON.parse(text);
                         title = meta.title || name;
                         updateTime = new Date(meta.update_time || meta.create_time || 0).getTime();
                     }
                } catch (e) {
                    // ignore
                }

                children.push({
                    name: name,
                    path: `${path}/${name}`,
                    kind: 'directory',
                    handle: handle,
                    children: undefined, // Lazy load? No, let's load levels on click to save perf?
                    // Actually, for "Conversation Explorer" we probably want to load Workspaces -> Categories -> Convs
                    // Let's go deep only if it's not a conversation folder yet
                    isOpen: false,
                    title: title,
                    updateTime
                });
            }
        }

        // Sort: Folders first, then by time desc if available, else name
        item.children = children.sort((a, b) => {
            if (a.updateTime && b.updateTime) return b.updateTime - a.updateTime;
            return a.name.localeCompare(b.name);
        });

        return item;
    };

    // Lazy load children
    const toggleFolder = async (item: TreeItem) => {
        if (item.kind !== 'directory') return;

        // If it's a conversation folder (has no children loaded yet, but we want to select it),
        // we actually want to "Select" it, not just toggle.
        // But here we are building a tree.
        // Heuristic: If it has `title` (populated from metadata), it's likely a conversation.
        // OR we can just check if it contains conversation.html

        if (item.children === undefined) {
             const subTree = await buildTree(item.handle as FileSystemDirectoryHandle, item.path);
             item.children = subTree.children;
        }

        // Force update signal
        // We need to mutate the state carefully or use a deep signal,
        // but replacing rootItem works for now to trigger re-render
        // However, standard signals are shallow.
        // Let's just update the specific item reference in a way that triggers UI?
        // Actually, we need to re-assign rootItem.value to trigger Preact re-render of the tree

        item.isOpen = !item.isOpen;
        rootItem.value = { ...rootItem.value! }; // Trigger update
    };

    const selectConversation = async (item: TreeItem) => {
        if (item.kind !== 'directory') return;

        // Cleanup previous URLs
        activeBlobUrls.value.forEach(url => URL.revokeObjectURL(url));
        activeBlobUrls.value = [];

        selectedItem.value = item;
        previewContent.value = '加载中...';

        try {
            // Try to read conversation.html
            const content = await readFile(item.handle as FileSystemDirectoryHandle, 'conversation.html');
            previewContent.value = content;
        } catch (e) {
            console.warn('No HTML found, trying JSON...');
             try {
                // Fallback: Read JSON and generate HTML on the fly
                const jsonStr = await readFile(item.handle as FileSystemDirectoryHandle, 'conversation.json');
                const conversation = JSON.parse(jsonStr);

                let attachments: any[] = [];
                try {
                    const metaStr = await readFile(item.handle as FileSystemDirectoryHandle, 'metadata.json');
                    const meta = JSON.parse(metaStr);
                    if (Array.isArray(meta.attachments)) {
                        attachments = meta.attachments;
                    }

                    // Try to load attachment files for preview
                    const attDirHandle = await (item.handle as FileSystemDirectoryHandle).getDirectoryHandle('attachments').catch(() => null);
                    if (attDirHandle && attachments.length > 0) {
                        const newBlobUrls: string[] = [];
                        // Iterate over files in attachments directory
                        // @ts-ignore
                        for await (const [name, handle] of attDirHandle.entries()) {
                             if (handle.kind === 'file') {
                                 // Find matching attachment in metadata
                                 // Metadata usually stores 'name' as saved filename
                                 const matchedAtt = attachments.find(a => a.name === name || a.saved_as === name);
                                 if (matchedAtt) {
                                     const file = await handle.getFile();
                                     const blobUrl = URL.createObjectURL(file);
                                     newBlobUrls.push(blobUrl);
                                     matchedAtt._overriddenUrl = blobUrl;
                                 }
                             }
                        }
                        activeBlobUrls.value = newBlobUrls;
                    }

                } catch (metaErr) {
                    // ignore missing metadata or attachments folder
                }

                const html = generateHTML(conversation, attachments);
                previewContent.value = html;
            } catch (jsonErr) {
                console.error('Failed to parse JSON or generate HTML', jsonErr);
                previewContent.value = '<div style="padding:20px; text-align:center;">无法读取或解析 conversation.json，也无 conversation.html</div>';
            }
        }
    };

    // Recursive Tree Component
    const renderTree = (item: TreeItem, level = 0) => {
        const isConv = !!item.title && item.title !== item.name; // Heuristic: has a human readable title
        const isSelected = selectedItem.value?.path === item.path;

        return (
            <div key={item.path}>
                <div
                    className={`explorer-tree-item ${isSelected ? 'selected' : ''}`}
                    style={{ paddingLeft: `${level * 16 + 12}px` }}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (isConv || (item.children && item.children.length === 0 && level >= 2)) {
                             selectConversation(item);
                        } else {
                            toggleFolder(item);
                        }
                    }}
                >
                    <span className="icon">{item.isOpen ? '📂' : '📁'}</span>
                    <span className="label" title={item.name}>{item.title || item.name}</span>
                </div>
                {item.isOpen && item.children && (
                    <div>
                        {item.children.map(child => renderTree(child, level + 1))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="cgptx-explorer-overlay">
            <div className="cgptx-explorer-window">
                <div className="cgptx-explorer-header">
                    <h3>本地历史记录</h3>
                    <button className="cgptx-btn" onClick={onClose}>关闭</button>
                </div>
                <div className="cgptx-explorer-body">
                    <div className="cgptx-explorer-sidebar">
                        {loading.value && <div>加载目录中...</div>}
                        {error.value && <div style={{color:'red', padding:'10px'}}>{error.value}</div>}
                        {!loading.value && rootItem.value && renderTree(rootItem.value)}
                    </div>
                    <div className="cgptx-explorer-preview">
                        {selectedItem.value ? (
                            <iframe
                                srcDoc={previewContent.value}
                                style={{ width: '100%', height: '100%', border: 'none', background: 'white' }}
                            />
                        ) : (
                            <div className="empty-state">请从左侧选择一个对话</div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
