const API_BASE_URL = 'http://127.0.0.1:8000';

// Elements
const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
const registerForm = document.getElementById('registerForm');
const registerMessage = document.getElementById('registerMessage');
const usersList = document.getElementById('usersList');
const refreshBtn = document.getElementById('refreshBtn');
const refreshHistoryBtn = document.getElementById('refreshHistoryBtn');
const attendanceLogsList = document.getElementById('attendanceLogsList');
const recognitionResultsList = document.getElementById('recognitionResultsList');

const toggleScannerBtn = document.getElementById('toggleScannerBtn');
const scannerStatusText = document.getElementById('scannerStatusText');
const registrationIdentity = document.getElementById('registrationIdentity');
const regStatusBanner = document.getElementById('regStatusBanner');
const registrationCardBody = document.querySelector('#registerView .camera-feed');
const mainRegisterBtn = document.querySelector('#registerForm .primary-btn');

// Webcam Elements
const videoElement = document.getElementById('videoElement');
const scannerVideo = document.getElementById('scannerVideo');
const ctx = canvasElement.getContext('2d');
const overlayCanvas = document.getElementById('overlayCanvas');
const registerOverlayCanvas = document.getElementById('registerOverlayCanvas');
const octx = overlayCanvas.getContext('2d');
const roctx = registerOverlayCanvas.getContext('2d');

// Batch Elements
const captureMultiBtn = document.getElementById('captureMultiBtn');
const batchRegisterSection = document.getElementById('batchRegisterSection');
const faceTaggerContainer = document.getElementById('faceTaggerContainer');
const submitBatchBtn = document.getElementById('submitBatchBtn');
const cancelBatchBtn = document.getElementById('cancelBatchBtn');
let extractedFaces = [];

let scannerInterval = null;
let registrationCheckInterval = null;
let isScannerRunning = false;
let isProcessingFrame = false;  // busy-guard: don't stack requests
let currentStream = null;

// Toast Utility
function showToast(message, type = 'success', duration = 3000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = {
        success: '✅',
        warning: '⚠️',
        error: '❌'
    };

    toast.innerHTML = `
        <div class="toast-icon">${icons[type] || '🔔'}</div>
        <div class="toast-content">
            <div class="toast-message">${message}</div>
        </div>
    `;

    container.appendChild(toast);

    // Force reflow for animation
    setTimeout(() => toast.classList.add('show'), 10);

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 400);
    }, duration);
}

// Tab Switching
tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        const target = btn.dataset.tab;

        tabBtns.forEach(b => b.classList.remove('active'));
        tabContents.forEach(c => c.classList.remove('active'));

        btn.classList.add('active');
        document.getElementById(`${target}View`).classList.add('active');

        // Specific tab initialization
        if (target === 'register') {
            initWebcam(videoElement);
            stopScanner();
            startRegistrationCheck();
        } else if (target === 'scanner') {
            initWebcam(scannerVideo);
            stopRegistrationCheck();
        } else if (target === 'history') {
            fetchAttendanceLogs();
            stopWebcam();
            stopRegistrationCheck();
        }
    });
});

async function startRegistrationCheck() {
    stopRegistrationCheck();
    registrationIdentity.classList.add('visible');
    registrationIdentity.textContent = 'Detecting...';
    registrationIdentity.className = 'identity-badge visible';

    registrationCheckInterval = setInterval(async () => {
        if (isProcessingFrame || !videoElement.videoWidth) return;

        isProcessingFrame = true;
        canvasElement.width = videoElement.videoWidth;
        canvasElement.height = videoElement.videoHeight;
        ctx.drawImage(videoElement, 0, 0);

        const imageData = canvasElement.toDataURL('image/jpeg', 0.6);

        try {
            const response = await fetch(`${API_BASE_URL}/attendance/recognize?fast_mode=true`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image_data: imageData })
            });
            const results = await response.json();

            // Draw overlays on registration video
            drawOverlays(registerOverlayCanvas, roctx, videoElement, results);

            if (results.length > 0) {
                const r = results[0];
                if (r.name === 'Unknown') {
                    registrationIdentity.textContent = '🆕 NEW FACE (SAFE)';
                    registrationIdentity.className = 'identity-badge visible new';

                    regStatusBanner.textContent = '✅ READY TO REGISTER';
                    regStatusBanner.className = 'status-banner show new';
                    registrationCardBody.classList.add('new-glow');
                    registrationCardBody.classList.remove('known-glow');
                    mainRegisterBtn.disabled = false;
                } else {
                    registrationIdentity.textContent = `⚠️ KNOWN: ${r.name}`;
                    registrationIdentity.className = 'identity-badge visible known';

                    regStatusBanner.textContent = '⚠️ ALREADY REGISTERED (DUPLICATE)';
                    regStatusBanner.className = 'status-banner show known';
                    registrationCardBody.classList.add('known-glow');
                    registrationCardBody.classList.remove('new-glow');
                    mainRegisterBtn.disabled = true;

                    // Add toast warning for duplicates
                    if (!this.lastWarnedId || this.lastWarnedId !== r.student_id) {
                        showToast(`Warning: ${r.name} is already registered.`, 'warning');
                        this.lastWarnedId = r.student_id;
                    }
                }
            } else {
                registrationIdentity.textContent = 'No Face Detected';
                registrationIdentity.className = 'identity-badge visible';
                this.lastWarnedId = null; // Reset
                resetRegUI();
            }
        } catch (error) {
            console.error('Registration identity check error:', error);
        } finally {
            isProcessingFrame = false;
        }
    }, 800);
}

function resetRegUI() {
    regStatusBanner.classList.remove('show');
    registrationCardBody.classList.remove('known-glow', 'new-glow');
    mainRegisterBtn.disabled = false;
}

function stopRegistrationCheck() {
    if (registrationCheckInterval) {
        clearInterval(registrationCheckInterval);
        registrationCheckInterval = null;
    }
    registrationIdentity.classList.remove('visible');
    if (roctx) roctx.clearRect(0, 0, registerOverlayCanvas.width, registerOverlayCanvas.height);
}

// Initialize Webcam
async function initWebcam(targetVideo) {
    stopWebcam();
    try {
        currentStream = await navigator.mediaDevices.getUserMedia({
            video: { width: 640, height: 480 }
        });
        targetVideo.srcObject = currentStream;
    } catch (err) {
        console.error("Error accessing webcam: ", err);
    }
}

function stopWebcam() {
    if (currentStream) {
        currentStream.getTracks().forEach(track => track.stop());
        currentStream = null;
    }
}

// Fetch and display users
async function fetchUsers() {
    try {
        const response = await fetch(`${API_BASE_URL}/users/`);
        if (!response.ok) throw new Error('Failed to fetch users');
        const users = await response.json();
        renderUsers(users);
    } catch (error) {
        console.error('Error fetching users:', error);
    }
}

function renderUsers(users) {
    usersList.innerHTML = users.length === 0
        ? `<tr><td colspan="4" style="text-align:center">No users registered yet.</td></tr>`
        : users.map(user => `
            <tr>
                <td>
                    <img src="${API_BASE_URL}/static/${user.student_id}.jpg" 
                         alt="${user.name}" 
                         style="width: 40px; height: 40px; border-radius: 50%; object-fit: cover; border: 2px solid var(--accent);"
                         onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' viewBox=\\'0 0 24 24\\' fill=\\'%2394a3b8\\'><path d=\\'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z\\'/></svg>'"
                    >
                </td>
                <td><strong>${user.name}</strong></td>
                <td>${user.student_id}</td>
                <td><span class="status-badge">Registered</span></td>
            </tr>
        `).join('');
}

// Fetch and display attendance logs
async function fetchAttendanceLogs() {
    try {
        const response = await fetch(`${API_BASE_URL}/attendance/logs`);
        const logs = await response.json();
        attendanceLogsList.innerHTML = logs.length === 0
            ? `<tr><td colspan="6" style="text-align:center">No logs found.</td></tr>`
            : logs.map(log => {
                const isUnknown = log.name === 'Unknown';
                const statusClass = log.status.toLowerCase().replace(' ', '-');
                return `
                <tr class="${isUnknown ? 'unknown-row' : ''}">
                    <td>${new Date(log.timestamp).toLocaleString()}</td>
                    <td><strong class="${isUnknown ? 'error-text' : ''}">${isUnknown ? 'Match Not Found' : log.name}</strong></td>
                    <td>${isUnknown ? '-' : log.student_id}</td>
                    <td><span class="status-badge ${statusClass}">${log.status}</span></td>
                    <td>${emotionMap[log.emotion ? log.emotion.toLowerCase() : 'neutral'] || '😐'} ${log.emotion || 'Neutral'}</td>
                    <td>${(log.confidence_score * 100).toFixed(1)}%</td>
                </tr>
            `}).join('');
    } catch (error) {
        console.error('Error fetching logs:', error);
    }
}

// Scanner Logic
toggleScannerBtn.addEventListener('click', () => {
    if (isScannerRunning) {
        stopScanner();
    } else {
        startScanner();
    }
});

function startScanner() {
    isScannerRunning = true;
    toggleScannerBtn.textContent = 'Stop Scanning';
    toggleScannerBtn.classList.replace('secondary-btn', 'danger-btn');
    scannerStatusText.textContent = 'Scanning Active...';
    document.querySelector('.status-dot').classList.add('active');

    scannerInterval = setInterval(processFrame, 800); // 0.8s gap for real-time responsiveness
}

function stopScanner() {
    isScannerRunning = false;
    if (scannerInterval) clearInterval(scannerInterval);
    toggleScannerBtn.textContent = 'Start Scanning';
    toggleScannerBtn.classList.replace('danger-btn', 'secondary-btn');
    scannerStatusText.textContent = 'Scanner Ready';
    document.querySelector('.status-dot').classList.remove('active');
}

async function processFrame() {
    if (!isScannerRunning || !scannerVideo.videoWidth) return;
    if (isProcessingFrame) return;   // skip if backend is still processing last frame

    isProcessingFrame = true;
    scannerStatusText.textContent = 'Analysing...';

    // Downscale to max 480px wide before sending — reduces payload ~4x vs 640px
    const MAX_W = 480;
    const vidW = scannerVideo.videoWidth;
    const vidH = scannerVideo.videoHeight;
    const scale = vidW > MAX_W ? MAX_W / vidW : 1;
    canvasElement.width = Math.round(vidW * scale);
    canvasElement.height = Math.round(vidH * scale);
    ctx.drawImage(scannerVideo, 0, 0, canvasElement.width, canvasElement.height);

    // 0.6 quality is plenty for face recognition — shaves ~40% off payload
    const imageData = canvasElement.toDataURL('image/jpeg', 0.6);

    try {
        const response = await fetch(`${API_BASE_URL}/attendance/recognize?fast_mode=true`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image_data: imageData })
        });
        const results = await response.json();
        renderRecognitionResults(results);
        drawOverlays(overlayCanvas, octx, scannerVideo, results);
    } catch (error) {
        console.error('Recognition error:', error);
    } finally {
        isProcessingFrame = false;
        if (isScannerRunning) scannerStatusText.textContent = 'Scanning Active...';
    }
}

const emotionMap = {
    'angry': '😠', 'disgust': '🤢', 'fear': '😨', 'happy': '😊',
    'sad': '😢', 'surprise': '😲', 'neutral': '😐'
};

const totalCountEl = document.getElementById('totalCount');
const roomSentimentEl = document.getElementById('roomSentiment');
let recognizedSet = new Set();
let emotionsFound = [];

function speak(text) {
    const msg = new SpeechSynthesisUtterance();
    msg.text = text;
    window.speechSynthesis.speak(msg);
}

function updateStats(results) {
    results.forEach(r => {
        if (r.name !== 'Unknown') {
            if (!recognizedSet.has(r.student_id)) {
                recognizedSet.add(r.student_id);
                speak(`Welcome ${r.name}`);
            }
            emotionsFound.push(r.emotion);
        }
    });

    if (totalCountEl) totalCountEl.textContent = recognizedSet.size;
    if (emotionsFound.length > 0 && roomSentimentEl) {
        const counts = emotionsFound.reduce((acc, e) => {
            acc[e] = (acc[e] || 0) + 1;
            return acc;
        }, {});
        const dominant = Object.keys(counts).reduce((a, b) => counts[a] > counts[b] ? a : b);
        roomSentimentEl.textContent = `${emotionMap[dominant] || '😐'} ${dominant}`;
    }
}

function renderRecognitionResults(results) {
    if (results.length === 0) return;

    updateStats(results);

    // We no longer filter out 'Unknown' faces
    if (results.length > 0) {
        if (recognitionResultsList.querySelector('.no-results')) {
            recognitionResultsList.innerHTML = '';
        }

        results.forEach(r => {
            const div = document.createElement('div');

            // Add a specific class for unknown faces to style them differently if needed
            const isUnknown = r.name === 'Unknown';
            div.className = `result-item animated ${isUnknown ? 'unknown-result' : ''}`;

            // For unknown faces, display "Match Not Found" instead of the status from backend
            // and hide the N/A student ID
            const displayName = isUnknown ? 'Match Not Found' : r.name;
            const displayStatus = isUnknown ? 'Unregistered' : r.status;
            const displaySid = isUnknown ? '' : `<span class="sid">${r.student_id}</span>`;

            div.innerHTML = `
                <div class="result-info">
                    <span class="name">${displayName} ${emotionMap[r.emotion] || '😐'}</span>
                    ${displaySid}
                </div>
                <span class="res-status ${isUnknown ? 'error-text' : ''}">${displayStatus}</span>
            `;
            recognitionResultsList.prepend(div);

            // Trigger Popups
            if (isUnknown) {
                showToast('Unknown Face Detected!', 'error', 2000);
            } else {
                showToast(`Welcome, ${r.name}!`, 'success', 2000);
            }
        });

        while (recognitionResultsList.children.length > 10) {
            recognitionResultsList.removeChild(recognitionResultsList.lastChild);
        }
    }
}

function drawOverlays(canvas, context, video, results) {
    if (!canvas || !context) return;

    // Clear previous drawings
    context.clearRect(0, 0, canvas.width, canvas.height);

    // Ensure overlay matches display size
    if (canvas.width !== video.clientWidth || canvas.height !== video.clientHeight) {
        canvas.width = video.clientWidth;
        canvas.height = video.clientHeight;
    }

    // Coordinates from backend are relative to the downscaled processing canvas
    const backendW = canvasElement.width;
    const backendH = canvasElement.height;
    const displayW = canvas.width;
    const displayH = canvas.height;

    if (backendW === 0 || backendH === 0) return;

    const scaleX = displayW / backendW;
    const scaleY = displayH / backendH;

    results.forEach(r => {
        if (!r.facial_area) return;

        const { x, y, w, h } = r.facial_area;
        const isUnknown = r.name === 'Unknown';

        // emerald-500 for known, red-500 for unknown
        const color = isUnknown ? '#ef4444' : '#10b981';

        // Draw Box
        context.strokeStyle = color;
        context.lineWidth = 3;
        context.lineJoin = 'round';
        context.strokeRect(x * scaleX, y * scaleY, w * scaleX, h * scaleY);

        // Label background
        context.fillStyle = color;
        const labelText = isUnknown ? 'UNKNOWN' : r.name.toUpperCase();
        context.font = '700 12px Inter, system-ui, sans-serif';
        const textMetrics = context.measureText(labelText);
        const labelW = textMetrics.width + 12;
        const labelH = 22;

        // Draw label box above the face
        context.fillRect(x * scaleX, (y * scaleY) - labelH, labelW, labelH);

        // Label Text
        context.fillStyle = '#ffffff';
        context.fillText(labelText, (x * scaleX) + 6, (y * scaleY) - 7);
    });

    // Clear boxes after timeout (faster for real-time)
    setTimeout(() => {
        if (isProcessingFrame) return;
        context.clearRect(0, 0, canvas.width, canvas.height);
    }, 800);
}

// Handle User Registration
registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('name').value;
    const student_id = document.getElementById('student_id').value;
    const submitBtn = registerForm.querySelector('button[type="submit"]');

    // UI Feedback
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span>Processing...</span>';
    registerMessage.textContent = 'Capturing...';
    registerMessage.className = 'message';

    // Ensure canvas has dimensions
    canvasElement.width = videoElement.videoWidth || 640;
    canvasElement.height = videoElement.videoHeight || 480;

    ctx.drawImage(videoElement, 0, 0, canvasElement.width, canvasElement.height);
    // Higher quality for registration
    const image_data = canvasElement.toDataURL('image/jpeg', 0.95);

    if (image_data.length < 1000) {
        registerMessage.textContent = 'Capture failed. Check camera.';
        registerMessage.className = 'message error-msg';
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Capture & Register</span>';
        return;
    }

    try {
        const response = await fetch(`${API_BASE_URL}/users/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, student_id, image_data })
        });

        const data = await response.json();

        if (response.ok) {
            registerMessage.textContent = 'User registered successfully!';
            registerMessage.className = 'message success-msg';
            registerForm.reset();
            fetchUsers();
        } else {
            registerMessage.textContent = data.detail || 'Registration failed.';
            registerMessage.className = 'message error-msg';
        }
    } catch (error) {
        console.error('Registration error:', error);
        registerMessage.textContent = 'Connection error. Is backend running?';
        registerMessage.className = 'message error-msg';
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Capture & Register</span>';
    }
});

// Multi-Face Batch Logic
captureMultiBtn.addEventListener('click', async () => {
    stopRegistrationCheck();
    registerMessage.textContent = 'Detecting faces in frame...';
    registerMessage.className = 'message';

    // UI Feedback
    captureMultiBtn.disabled = true;
    captureMultiBtn.innerHTML = '<span>Extracting...</span>';

    canvasElement.width = videoElement.videoWidth;
    canvasElement.height = videoElement.videoHeight;
    ctx.drawImage(videoElement, 0, 0);
    const imageData = canvasElement.toDataURL('image/jpeg', 0.9);

    try {
        const response = await fetch(`${API_BASE_URL}/users/extract_faces`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image_data: imageData })
        });
        extractedFaces = await response.json();

        if (extractedFaces.length > 0) {
            renderFaceTagger();
            batchRegisterSection.style.display = 'block';
            document.querySelector('#registerView .view-grid').style.display = 'none';
            registerMessage.textContent = `Found ${extractedFaces.length} face(s). Please tag them below.`;
            registerMessage.className = 'message success-msg';
        } else {
            registerMessage.textContent = 'No faces detected in the current frame.';
            registerMessage.className = 'message error-msg';
            startRegistrationCheck();
        }
    } catch (error) {
        console.error('Extraction error:', error);
        registerMessage.textContent = 'Failed to extract faces. Check backend console.';
        registerMessage.className = 'message error-msg';
        startRegistrationCheck();
    } finally {
        captureMultiBtn.disabled = false;
        captureMultiBtn.innerHTML = '<span>Multi-Face Mode (Batch)</span>';
    }
});

function renderFaceTagger() {
    faceTaggerContainer.innerHTML = extractedFaces.map(face => `
        <div class="tag-item animated">
            <img src="${face.image_data}" alt="Face ${face.face_id}">
            <div class="input-group">
                <input type="text" class="batch-name" required placeholder=" ">
                <label>Full Name</label>
            </div>
            <div class="input-group">
                <input type="text" class="batch-sid" required placeholder=" ">
                <label>Student ID</label>
            </div>
        </div>
    `).join('');
}

submitBatchBtn.addEventListener('click', async () => {
    const items = document.querySelectorAll('.tag-item');
    const users = [];
    let valid = true;

    items.forEach((item, index) => {
        const nameInput = item.querySelector('.batch-name');
        const sidInput = item.querySelector('.batch-sid');

        if (nameInput.value && sidInput.value) {
            users.push({
                name: nameInput.value,
                student_id: sidInput.value,
                image_data: extractedFaces[index].image_data,
                embedding: extractedFaces[index].embedding
            });
        } else if (nameInput.value || sidInput.value) {
            valid = false;
            item.style.borderColor = 'var(--error)';
        }
    });

    if (!valid || users.length === 0) {
        alert("Please provide both Name and ID for the faces you wish to register.");
        return;
    }

    submitBatchBtn.disabled = true;
    submitBatchBtn.innerHTML = '<span>Registering All...</span>';

    try {
        const response = await fetch(`${API_BASE_URL}/users/batch_register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ users })
        });
        const data = await response.json();

        if (response.ok) {
            alert(data.message);
            resetBatchUI();
            fetchUsers();
        } else {
            alert("Registration failed: " + (data.detail || "Server error"));
        }
    } catch (error) {
        console.error('Batch registration error:', error);
        alert("Connection lost. Please retry.");
    } finally {
        submitBatchBtn.disabled = false;
        submitBatchBtn.innerHTML = '<span>Register All Faces</span>';
    }
});

cancelBatchBtn.addEventListener('click', resetBatchUI);

function resetBatchUI() {
    batchRegisterSection.style.display = 'none';
    document.querySelector('#registerView .view-grid').style.display = 'grid';
    faceTaggerContainer.innerHTML = '';
    extractedFaces = [];
    registerMessage.textContent = '';
    startRegistrationCheck();
}

// Refresh Listeners
if (refreshBtn) refreshBtn.addEventListener('click', fetchUsers);
if (refreshHistoryBtn) refreshHistoryBtn.addEventListener('click', fetchAttendanceLogs);

// Initial Load
document.addEventListener('DOMContentLoaded', () => {
    initWebcam(videoElement);
    fetchUsers();
    fetchAttendanceLogs();
});
