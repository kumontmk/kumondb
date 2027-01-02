import { auth, requireAuth, logout, db } from './auth.js';
import { ref, update, remove, onValue, push } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { i18nReady, t, currentLanguage } from './notes-i18n.js';

document.addEventListener('DOMContentLoaded', async () => {
    await i18nReady.catch(() => {});

    const bodyEditor = document.getElementById('noteBodyInput');
    if (bodyEditor) {
        bodyEditor.setAttribute('data-placeholder', t('notes.bodyPlaceholder'));
    }

    const isAuth = requireAuth();
    if (!isAuth) return;

    const storedUser = sessionStorage.getItem('kumonUser');
    let currentUserUid = auth.currentUser?.uid;
    
    if (!currentUserUid && storedUser) {
        try { currentUserUid = JSON.parse(storedUser).uid; } catch(e) {}
    }

    if (storedUser) {
        const user = JSON.parse(storedUser);
        const userInfoEl = document.getElementById('userInfo');
        if (userInfoEl) userInfoEl.textContent = t('notes.userNotesHeader', { name: user.name || user.email });
    }
    window.addEventListener('kumonUserNameUpdated', (ev) => {
        const nextName = ev?.detail?.name;
        const el = document.getElementById('userInfo');
        if (nextName && el) el.textContent = t('notes.userNotesHeader', { name: nextName });
    });

    document.getElementById('logoutBtn')?.addEventListener('click', logout);

    if (currentUserUid) {
        initNotesPage(currentUserUid);
    } else {
        document.getElementById('notesGrid').innerHTML = `<div class="empty-state">${t('notes.sessionError')}</div>`;
    }
});

function initNotesPage(uid) {
    const notesGrid = document.getElementById('notesGrid');
    const modal = document.getElementById('noteModal');
    const form = document.getElementById('noteForm');
    const addBtn = document.getElementById('addNoteBtn');
    const cancelBtn = document.getElementById('cancelModal');
    
    // View Modal Elements
    const viewModal = document.getElementById('viewNoteModal');
    const closeViewBtn = document.getElementById('closeViewModal');
    const viewTitle = document.getElementById('viewNoteTitle');
    const viewMeta = document.getElementById('viewNoteMeta');
    const viewBody = document.getElementById('viewNoteBody');
    const viewEditBtn = document.getElementById('viewEditBtn');
    const viewDeleteBtn = document.getElementById('viewDeleteBtn');
    
    let currentViewNoteId = null;
    let currentNotesArray = []; // Keep track of notes for the view modal

    // Modal Controls
    const openModal = () => { modal.classList.remove('hidden'); };
    const closeModal = () => { modal.classList.add('hidden'); };
    const openViewModal = () => { viewModal.classList.remove('hidden'); };
    const closeViewModal = () => { viewModal.classList.add('hidden'); };

    // Rich Text Toolbar Listeners
    document.getElementById('boldBtn').addEventListener('click', () => document.execCommand('bold'));
    document.getElementById('italicBtn').addEventListener('click', () => document.execCommand('italic'));

    addBtn.addEventListener('click', () => {
        form.reset();
        document.getElementById('noteId').value = '';
        document.getElementById('noteBodyInput').innerHTML = ''; // Clear rich text
        document.getElementById('modalTitle').textContent = t('notes.modalAddTitle');
        openModal();
    });

    cancelBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
    
    closeViewBtn.addEventListener('click', closeViewModal);
    viewModal.addEventListener('click', (e) => { if (e.target === viewModal) closeViewModal(); });

    // View Modal Actions
    viewEditBtn.addEventListener('click', () => {
        const note = currentNotesArray.find(n => n.id === currentViewNoteId);
        if (note) {
            document.getElementById('noteId').value = note.id;
            document.getElementById('noteTitleInput').value = note.title;
            document.getElementById('noteBodyInput').innerHTML = sanitizeNoteHtml(note.body); // Sanitized HTML
            document.getElementById('modalTitle').textContent = t('notes.modalEditTitle');
            closeViewModal();
            openModal();
        }
    });

    viewDeleteBtn.addEventListener('click', async () => {
        if (confirm(t('notes.confirmDelete'))) {
            try { 
                await remove(ref(db, `notes/${uid}/${currentViewNoteId}`)); 
                closeViewModal();
            } catch (err) { alert(t('notes.deleteFailed')); }
        }
    });

    // Save / Update Note
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const noteId = document.getElementById('noteId').value;
        const title = document.getElementById('noteTitleInput').value.trim();
        
        // Get & sanitize HTML from contenteditable div
        const bodyEl = document.getElementById('noteBodyInput');
        const body = sanitizeNoteHtml(bodyEl.innerHTML.trim());

        // Check if body is actually empty (contenteditable might leave <br> tags)
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = body;
        const isBodyEmpty = !tempDiv.textContent.trim();

        if (!title || isBodyEmpty) return alert(t('notes.fillRequired'));

        const saveBtn = document.getElementById('saveNoteBtn');
        saveBtn.disabled = true;
        saveBtn.textContent = t('common.saving');

        const noteData = { title, body, updatedAt: new Date().toISOString() };

        try {
            if (noteId) {
                await update(ref(db, `notes/${uid}/${noteId}`), noteData);
            } else {
                noteData.createdAt = new Date().toISOString();
                await push(ref(db, `notes/${uid}`), noteData);
            }
            closeModal();
        } catch (err) {
            console.error('Error saving note:', err);
            alert(t('notes.saveFailed'));
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = t('notes.saveNoteBtn');
        }
    });

    // Real-time Listener
    onValue(ref(db, `notes/${uid}`), (snapshot) => {
        renderNotes(snapshot.val() || {});
    });

    function renderNotes(notesObj) {
        notesGrid.innerHTML = '';
        currentNotesArray = Object.entries(notesObj).map(([id, data]) => ({ id, ...data }));
        currentNotesArray.sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

        if (currentNotesArray.length === 0) {
            notesGrid.innerHTML = `<div class="empty-state">${escapeHtml(t('notes.emptyState'))}</div>`;
            return;
        }

        const dateLocale = currentLanguage() === 'zh-TW' ? 'zh-TW' : 'en-US';
        currentNotesArray.forEach(note => {
            const card = document.createElement('div');
            card.className = 'note-card';
            const updatedDate = new Date(note.updatedAt || note.createdAt).toLocaleString(dateLocale);

            const safeBody = sanitizeNoteHtml(note.body);
            card.innerHTML = `
                <div class="note-title">${escapeHtml(note.title)}</div>
                <div class="note-body">${safeBody}</div>
                <div class="note-meta">${escapeHtml(t('notes.lastUpdated', { date: updatedDate }))}</div>
                <div class="note-actions">
                    <button class="secondary edit-btn" data-id="${escapeHtml(note.id)}">${escapeHtml(t('notes.editBtn'))}</button>
                    <button class="danger delete-btn" data-id="${escapeHtml(note.id)}">${escapeHtml(t('notes.deleteBtn'))}</button>
                </div>
            `;
            
            // Click anywhere on the card to open the View Modal
            card.addEventListener('click', (e) => {
                // Ignore if the user clicked the Edit or Delete buttons
                if (e.target.closest('.note-actions')) return; 
                
                currentViewNoteId = note.id;
                viewTitle.textContent = note.title;
                viewMeta.textContent = t('notes.lastUpdated', { date: updatedDate });
                viewBody.innerHTML = safeBody; // Render sanitized HTML
                openViewModal();
            });

            notesGrid.appendChild(card);
        });

        // Attach listeners to Edit/Delete buttons (with stopPropagation to prevent triggering the card click)
        document.querySelectorAll('.edit-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const note = currentNotesArray.find(n => n.id === btn.dataset.id);
                if (note) {
                    document.getElementById('noteId').value = note.id;
                    document.getElementById('noteTitleInput').value = note.title;
                    document.getElementById('noteBodyInput').innerHTML = sanitizeNoteHtml(note.body);
                    document.getElementById('modalTitle').textContent = t('notes.modalEditTitle');
                    openModal();
                }
            });
        });

        document.querySelectorAll('.delete-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (confirm(t('notes.confirmDelete'))) {
                    try { await remove(ref(db, `notes/${uid}/${btn.dataset.id}`)); } 
                    catch (err) { alert(t('notes.deleteFailed')); }
                }
            });
        });
    }

    // Basic XSS prevention for Titles and Dates (NOT for the note body)
    function sanitizeNoteHtml(html) {
        const raw = String(html || '');
        if (!window.DOMPurify) return escapeHtml(raw);
        return window.DOMPurify.sanitize(raw, {
            ALLOWED_TAGS: [
                'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'strike',
                'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
                'ul', 'ol', 'li', 'blockquote', 'div', 'span', 'pre', 'code', 'hr', 'a'
            ],
            ALLOWED_ATTR: ['href', 'target', 'rel'],
            FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'svg'],
            ALLOW_DATA_ATTR: false
        });
    }

    function escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}