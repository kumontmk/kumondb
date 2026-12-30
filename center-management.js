import { db, requireAuth, getCentersMeta } from './auth.js';
import { ref, set, get, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { i18nReady, t } from './center-management-i18n.js';

if (!requireAuth()) throw new Error("Auth required");
const auth = getAuth();

// DOM Elements
const mainContent = document.getElementById('mainContent');
const accessDenied = document.getElementById('accessDenied');
const centersGrid = document.getElementById('centersGrid');
const centerModal = document.getElementById('centerModal');
const centerForm = document.getElementById('centerForm');
const pageLoader = document.getElementById('page-loader');

let centers = {};
let currentNfcUid = '';
let nfcAbortController = null; 

// ==========================================
// 1. AUTHORIZATION CHECK
// ==========================================
function getEmpPositions(emp) {
    if (Array.isArray(emp.positions)) return emp.positions;
    if (emp.position) return [emp.position];
    return [];
}

async function checkAuthorization(user) {
    if (!user) {
        showAccessDenied(t('cm.pleaseLoginTitle'), `<p>${t('cm.noUserSession')}</p>`);
        return false;
    }
    
    const actualEmail = user.email?.toLowerCase() || '';
    if (actualEmail === 'kumonchamps@gmail.com') {
        grantAccess();
        return true;
    }

    try {
        // 1. Check users/{uid} path
        const userSnap = await get(ref(db, `users/${user.uid}`));
        const userData = userSnap.val();
        
        if (userData) {
            // Convert all positions to lowercase and check if it includes 'manager' or 'master admin'
            const userPositions = getEmpPositions(userData).map(p => p.trim().toLowerCase());
            if (userPositions.includes('manager') || userPositions.includes('master admin')) {
                grantAccess();
                return true;
            }
        }

        // 2. Check employees path
        const empSnap = await get(ref(db, 'employees'));
        const empData = empSnap.val();
        
        if (empData) {
            const matchingEmp = Object.values(empData).find(e => e.email?.toLowerCase() === user.email?.toLowerCase());
            if (matchingEmp) {
                const empPositions = getEmpPositions(matchingEmp).map(p => p.trim().toLowerCase());
                if (empPositions.includes('manager') || empPositions.includes('master admin')) {
                    grantAccess();
                    return true;
                }
            }
        }
    } catch (err) {
        console.error('❌ Error checking user role:', err);
    }

    // If all checks fail
    showAccessDenied(
        t('cm.accessRestrictedTitle'),
        `<p><strong>${t('cm.notAuthorizedEmail', { email: user.email })}</strong></p><p>${t('cm.accessRestrictedBodyDetail')}</p>`
    );
    return false;
}

function grantAccess() {
    if (accessDenied) accessDenied.classList.add('hidden');
    if (mainContent) {
        mainContent.classList.remove('hidden');
        if(pageLoader) pageLoader.classList.add('hidden');
    }
}

function showAccessDenied(title, messageHtml) {
    if (mainContent) mainContent.classList.add('hidden');
    if (accessDenied) {
        accessDenied.classList.remove('hidden');
        if(pageLoader) pageLoader.classList.add('hidden');
        
        // Dynamically inject the content and the working button
        const content = accessDenied.querySelector('.access-denied-content');
        if (content) {
            content.innerHTML = `
                <h2>${title}</h2>
                ${messageHtml}
                <button id="backToCenters" class="primary" style="margin-top:1rem">${t('cm.backToCentersBtn')}</button>
            `;
        }
    }
    
    // Attach the event listener immediately after injecting the button
    document.getElementById('backToCenters')?.addEventListener('click', () => {
        window.location.href = 'centers.html';
    });
}

// ==========================================
// 2. APP INITIALIZATION & DATA LOADING
// ==========================================
onAuthStateChanged(auth, async (user) => {
    await i18nReady.catch(() => {});
    const isAuthorized = await checkAuthorization(user);
    if (isAuthorized) {
        initApp();
    }
});

function initApp() {    
    document.getElementById('addCenterBtn').addEventListener('click', () => openModal(null));
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('cancelBtn').addEventListener('click', closeModal);
    centerForm.addEventListener('submit', saveCenter);

    // NFC Buttons
    document.getElementById('readNfcBtn').addEventListener('click', readNfcTag);
    document.getElementById('writeNfcBtn').addEventListener('click', writeNfcTag);
    document.getElementById('clearNfcBtn').addEventListener('click', clearNfcUid);
    
    // Manual UID Input
    document.getElementById('manualNfcUid').addEventListener('input', (e) => {
        currentNfcUid = e.target.value.trim();
        updateNfcUi();
    });

    checkNfcSupport();
    loadCenters();
}

async function loadCenters() {
    try {
        centers = await getCentersMeta({ extended: true });
        migrateCenterCoordinates();
        renderCenters();
    } catch (err) {
        console.error('Failed to load centers:', err);
    }
}

function migrateCenterCoordinates() {
    const knownCoords = {
        'Kumon Taipa Mei Keng': { lat: 22.15680419404832, lng: 113.55310261763758 },
        'Kumon Taipa Pac Tat': { lat: 22.15864298997591, lng: 113.54896029627456 },
        'Kumon Champs': { lat: 22.202188413699155, lng: 113.54954818278166 },
        'Kumon Tap Siac': { lat: 22.19974168219132, lng: 113.54570239996973 }
    };

    Object.entries(centers).forEach(([id, data]) => {
        if ((!data.lat || !data.lng) && knownCoords[data.name]) {
            console.log(`📍 Auto-migrating coordinates for ${data.name}`);
            data.lat = knownCoords[data.name].lat;
            data.lng = knownCoords[data.name].lng;
            update(ref(db, `centers/${id}`), {
                lat: knownCoords[data.name].lat,
                lng: knownCoords[data.name].lng
            });
        }
    });
}

function renderCenters() {
    centersGrid.innerHTML = '';
    
    if (Object.keys(centers).length === 0) {
        centersGrid.innerHTML = `<p style="grid-column: 1/-1; text-align:center; color: var(--text-light);">${t('cm.emptyCenters')}</p>`;
        return;
    }

    Object.entries(centers).forEach(([id, data]) => {
        const isDisabled = data.isDisabled === true;
        const card = document.createElement('div');
        card.className = `center-card-item ${isDisabled ? 'disabled' : ''}`;
        
        const statusBadge = isDisabled 
            ? `<span class="status-badge disabled">${t('cm.statusDisabled')}</span>` 
            : `<span class="status-badge active">${t('cm.statusActive')}</span>`;

        const nfcStatus = data.nfcUid 
            ? `<div class="nfc-status registered"><span>${t('cm.nfcUidLabel')}</span> <code>${data.nfcUid}</code></div>`
            : `<div class="nfc-status"><span>${t('cm.nfcNoTagCard')}</span></div>`;

        card.innerHTML = `
            <h3>${data.name || id} ${statusBadge}</h3>
            <p><strong>${t('cm.cardAddress')}</strong> ${data.address || '-'}</p>
            <p><strong>${t('cm.cardGps')}</strong> ${data.lat && data.lng ? `${data.lat}, ${data.lng}` : t('cm.notSet')}</p>
            <p><strong>${t('cm.cardPhone')}</strong> ${data.phone || '-'}</p>
            <p><strong>${t('cm.cardHours')}</strong> ${data.hours || '-'}</p>
            ${nfcStatus}
            <div class="actions">
                <button class="secondary edit-btn" data-id="${id}">${t('cm.editBtn')}</button>
                <button class="${isDisabled ? 'success' : 'danger'} toggle-btn" data-id="${id}" data-disable="${!isDisabled}">
                    ${isDisabled ? t('cm.enableBtn') : t('cm.disableBtn')}
                </button>
            </div>
        `;
        centersGrid.appendChild(card);
    });

    document.querySelectorAll('.edit-btn').forEach(btn => {
        btn.addEventListener('click', (e) => openModal(e.target.dataset.id));
    });

    document.querySelectorAll('.toggle-btn').forEach(btn => {
        btn.addEventListener('click', (e) => toggleCenterStatus(e.target.dataset.id, e.target.dataset.disable === 'true'));
    });
}

// ==========================================
// 3. MODAL & CRUD OPERATIONS
// ==========================================
function openModal(id) {
    centerForm.reset();
    currentNfcUid = '';
    
    if (id && centers[id]) {
        document.getElementById('modalTitle').textContent = t('cm.modalEditTitle');
        document.getElementById('centerId').value = id;
        const c = centers[id];
        document.getElementById('centerName').value = c.name || '';
        document.getElementById('centerAddress').value = c.address || '';
        document.getElementById('centerLat').value = c.lat || '';
        document.getElementById('centerLng').value = c.lng || '';
        document.getElementById('centerPhone').value = c.phone || '';
        document.getElementById('centerHours').value = c.hours || '';
        
        currentNfcUid = c.nfcUid || '';
    } else {
        document.getElementById('modalTitle').textContent = t('cm.modalAddTitle');
        document.getElementById('centerId').value = '';
    }
    
    updateNfcUi();
    centerModal.classList.remove('hidden');
}

function closeModal() {
    centerModal.classList.add('hidden');
    if (nfcAbortController) {
        nfcAbortController.abort();
        nfcAbortController = null;
    }
}

async function saveCenter(e) {
    e.preventDefault();
    const id = document.getElementById('centerId').value;
    const name = document.getElementById('centerName').value.trim();
    
    if (!name) return alert(t('cm.alertNameRequired'));

    const centerData = {
        name: name,
        address: document.getElementById('centerAddress').value.trim(),
        lat: parseFloat(document.getElementById('centerLat').value) || null,
        lng: parseFloat(document.getElementById('centerLng').value) || null,
        phone: document.getElementById('centerPhone').value.trim(),
        hours: document.getElementById('centerHours').value.trim(),
        nfcUid: currentNfcUid,
        updatedAt: new Date().toISOString()
    };

    try {
        if (id) {
            await update(ref(db, `centers/${id}`), centerData);
            alert(t('cm.alertUpdated'));
        } else {
            const newId = name.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
            centerData.createdAt = new Date().toISOString();
            centerData.isDisabled = false;
            await set(ref(db, `centers/${newId}`), centerData);
            alert(t('cm.alertAdded'));
        }
        closeModal();
        await loadCenters();
    } catch (err) {
        console.error('Save error:', err);
        alert(t('cm.alertSaveFailed', { message: err.message }));
    }
}

async function toggleCenterStatus(id, disable) {
    if (!confirm(disable ? t('cm.confirmDisable') : t('cm.confirmEnable'))) return;

    try {
        await update(ref(db, `centers/${id}`), { isDisabled: disable, updatedAt: new Date().toISOString() });
        await loadCenters();
        alert(disable ? t('cm.alertDisabled') : t('cm.alertEnabled'));
    } catch (err) {
        alert(t('cm.alertStatusFailed'));
    }
}

// ==========================================
// 4. NFC FUNCTIONALITY (Web NFC API)
// ==========================================
function checkNfcSupport() {
    // FIX: Check for NDEFReader (which handles both reading and writing)
    const isSupported = 'NDEFReader' in window;
    const warning = document.getElementById('nfcWarning');
    const readBtn = document.getElementById('readNfcBtn');
    const writeBtn = document.getElementById('writeNfcBtn');

    if (!isSupported) {
        warning.classList.remove('hidden');
        readBtn.disabled = true;
        writeBtn.disabled = true;
    }
}

function updateNfcUi() {
    const statusText = document.getElementById('nfcStatusText');
    const statusBox = document.getElementById('nfcStatusBox');
    const clearBtn = document.getElementById('clearNfcBtn');
    const manualInput = document.getElementById('manualNfcUid');

    if (currentNfcUid) {
        statusText.innerHTML = `${t('cm.nfcRegisteredUid')} <code>${currentNfcUid}</code>`;
        statusBox.classList.add('registered');
        clearBtn.style.display = 'inline-flex';
    } else {
        statusText.textContent = t('cm.nfcNoTag');
        statusBox.classList.remove('registered');
        clearBtn.style.display = 'none';
    }

    if (manualInput && manualInput.value !== currentNfcUid) {
        manualInput.value = currentNfcUid;
    }
}

function clearNfcUid() {
    currentNfcUid = '';
    updateNfcUi();
}

async function readNfcTag() {
    if (!('NDEFReader' in window)) return alert(t('cm.nfcNotSupported'));
    
    if (nfcAbortController) {
        nfcAbortController.abort();
    }
    nfcAbortController = new AbortController();

    try {
        const reader = new NDEFReader();
        reader.onreading = (event) => {
            if (nfcAbortController) nfcAbortController.abort();
            
            const uid = Array.from(event.serialNumber)
                .map(b => b.toString(16).padStart(2, '0'))
                .join(':')
                .toUpperCase();
            
            currentNfcUid = uid;
            updateNfcUi();
            alert(t('cm.nfcReadSuccess', { uid }));
        };
        
        reader.onreadingerror = () => {
            alert(t('cm.nfcReadError'));
        };

        await reader.scan({ signal: nfcAbortController.signal });
    } catch (err) {
        if (err.name === 'AbortError') return;
        if (err.name === 'NotAllowedError') {
            alert(t('cm.nfcPermissionDeniedRead'));
        } else {
            alert(t('cm.nfcScanFailed', { message: err.message }));
        }
    }
}

async function writeNfcTag() {
    // FIX: Check for NDEFReader, not NDEFWriter
    if (!('NDEFReader' in window)) return alert(t('cm.nfcNotSupportedWrite'));
    
    const centerId = document.getElementById('centerId').value;
    const centerName = document.getElementById('centerName').value.trim();
    
    if (!centerId && !centerName) {
        return alert(t('cm.nfcSaveCenterFirst'));
    }

    const baseUrl = window.location.origin + window.location.pathname.replace('center-management.html', 'timecard.html');
    const nfcUrl = `${baseUrl}?nfc_clock=1&center=${centerId}`;

    try {
        // FIX: Use NDEFReader for writing, exactly like the official Google sample
        const ndef = new NDEFReader();
        
        // Write the URL as a URL record
        await ndef.write({
            records: [{ recordType: "url", data: nfcUrl }]
        });
        
        alert(t('cm.nfcWriteSuccess', { url: nfcUrl }));
    } catch (err) {
        if (err.name === 'NotAllowedError') {
            alert(t('cm.nfcPermissionDeniedWrite'));
        } else {
            alert(t('cm.nfcWriteFailed', { message: err.message }));
        }
    }
}