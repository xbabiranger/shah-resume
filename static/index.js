function calculate() {
  let V = parseFloat(document.getElementById('voltage').value);
  let I = parseFloat(document.getElementById('current').value);
  let R = parseFloat(document.getElementById('resistance').value);

  if (!isNaN(V) && !isNaN(R) && isNaN(I)) {
    document.getElementById('current').value = (V / R).toFixed(2);
  } else if (!isNaN(V) && !isNaN(I) && isNaN(R)) {
    document.getElementById('resistance').value = (V / I).toFixed(2);
  } else if (!isNaN(I) && !isNaN(R) && isNaN(V)) {
    document.getElementById('voltage').value = (I * R).toFixed(2);
  } else {
    alert('Please fill in exactly two values.');
  }
}

// Smooth Scrolling
document.querySelectorAll('nav a').forEach(anchor => {
  anchor.addEventListener('click', function (e) {
    e.preventDefault();
    let target = document.querySelector(this.getAttribute('href'));
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});

// Fade-in Scroll Animation
const fadeElements = document.querySelectorAll('.fade-in');
function checkFadeIn() {
  fadeElements.forEach(el => {
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight - 100) {
      el.classList.add('show');
    }
  });
}
window.addEventListener('scroll', checkFadeIn);
window.addEventListener('load', checkFadeIn);

// =============================
// ROI CONFIG (change only here)
// =============================
const roiConfig = {
  x: 0,   // distance from left (will be auto-centered)
  y: 0,   // distance from top (will be auto-centered)
  width: 220,
  height: 100
};

// Global variables for camera control
let cameraActive = false;
let processingInterval = null;
let roiInterval = null;

// Work 2: Camera + Resistor Detector with ROI
async function startCamera() {
  if (cameraActive) {
    console.log("📷 Camera already active");
    return;
  }

  try {
    let stream = await navigator.mediaDevices.getUserMedia({ 
      video: { 
        width: { ideal: 640 }, 
        height: { ideal: 480 } 
      } 
    });
    const video = document.getElementById("video");
    video.srcObject = stream;
    cameraActive = true;
    
    // Update button text/state
    const startButton = document.getElementById("start-camera-btn");
    const stopButton = document.getElementById("stop-camera-btn");
    if (startButton) startButton.style.display = "none";
    if (stopButton) stopButton.style.display = "inline-block";
    
    // Wait for video to be ready before drawing ROI
    video.addEventListener('loadedmetadata', () => {
      console.log("✅ Camera started successfully, video dimensions:", video.videoWidth, "x", video.videoHeight);
      setupROICanvas();
      drawROI(); // Draw ROI immediately when video is ready
      
      // Start processing intervals
      processingInterval = setInterval(sendFrame, 2000);
      roiInterval = setInterval(drawROI, 500);
    });
    
  } catch (err) {
    console.error("❌ Camera error:", err);
    alert("Camera access blocked: " + err);
  }
}

// Stop camera function
function stopCamera() {
  if (!cameraActive) {
    console.log("📷 Camera already stopped");
    return;
  }

  const video = document.getElementById("video");
  const stream = video.srcObject;
  
  if (stream) {
    // Stop all video tracks
    const tracks = stream.getTracks();
    tracks.forEach(track => track.stop());
    video.srcObject = null;
  }
  
  // Clear intervals
  if (processingInterval) {
    clearInterval(processingInterval);
    processingInterval = null;
  }
  if (roiInterval) {
    clearInterval(roiInterval);
    roiInterval = null;
  }
  
  // Clear canvas
  const overlayCanvas = document.getElementById('overlay');
  if (overlayCanvas) {
    const ctx = overlayCanvas.getContext("2d");
    ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  }
  
  // Reset display
  document.getElementById("resistor-value").innerText = "Value: --";
  document.getElementById("resistor-bands").innerText = "Bands: --";
  
  cameraActive = false;
  
  // Update button text/state
  const startButton = document.getElementById("start-camera-btn");
  const stopButton = document.getElementById("stop-camera-btn");
  if (startButton) startButton.style.display = "inline-block";
  if (stopButton) stopButton.style.display = "none";
  
  console.log("📷 Camera stopped");
}

function setupROICanvas() {
  const video = document.getElementById("video");
  const overlayCanvas = document.getElementById('overlay');
  
  // Match canvas size to video display size
  const rect = video.getBoundingClientRect();
  overlayCanvas.width = video.videoWidth;
  overlayCanvas.height = video.videoHeight;
  overlayCanvas.style.width = rect.width + 'px';
  overlayCanvas.style.height = rect.height + 'px';
  
  console.log("📐 Canvas setup - Video:", video.videoWidth, "x", video.videoHeight, "Display:", rect.width, "x", rect.height);
}

function captureFrame() {
  if (!cameraActive) return null;
  
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const video = document.getElementById("video");

  if (video.videoWidth === 0 || video.videoHeight === 0) {
    console.warn("⚠️ Video not ready yet");
    return null;
  }

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;

  // Draw the video frame
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  // Update ROI position (center it)
  roiConfig.x = (video.videoWidth - roiConfig.width) / 2;
  roiConfig.y = (video.videoHeight - roiConfig.height) / 2;

  // Crop only the ROI
  const roiCanvas = document.createElement("canvas");
  roiCanvas.width = roiConfig.width;
  roiCanvas.height = roiConfig.height;
  const roiContext = roiCanvas.getContext("2d");
  roiContext.drawImage(
    canvas,
    roiConfig.x, roiConfig.y, roiConfig.width, roiConfig.height, // source area
    0, 0, roiConfig.width, roiConfig.height                      // destination size
  );

  return roiCanvas.toDataURL("image/jpeg");
}

async function sendFrame() {
  if (!cameraActive) return;
  
  let frame = captureFrame();
  if (!frame) {
    console.warn("⚠️ No frame captured, skipping...");
    return;
  }

  try {
    let response = await fetch("/process_frame", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: frame })
    });

    let data = await response.json();
    document.getElementById("resistor-value").innerText = "Value: " + (data.value || "--");

    let bandsEl = document.getElementById("resistor-bands");
    if (data.bands && data.bands.length > 0) {
      bandsEl.innerHTML = "Bands: " + data.bands.map(b => `<span class="band ${b}">${b}</span>`).join(" ");
    } else {
      bandsEl.innerText = "Bands: --";
    }

    // Show debug info if available
    if (data.debug_info) {
      console.log("🔍 Debug:", data.debug_info);
    }

  } catch (err) {
    console.error("❌ Error sending frame:", err);
  }
}

// ---- ROI Overlay Box Drawing ----
function drawROI() {
  if (!cameraActive) return;
  
  const video = document.getElementById("video");
  const overlayCanvas = document.getElementById('overlay');
  
  if (!video || !overlayCanvas) {
    console.warn("⚠️ Video or overlay canvas not found");
    return;
  }

  if (video.videoWidth === 0 || video.videoHeight === 0) {
    console.warn("⚠️ Video not ready for ROI drawing");
    return;
  }

  const ctx = overlayCanvas.getContext("2d");
  
  // Clear previous drawings
  ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  // Auto-center ROI
  roiConfig.x = (video.videoWidth - roiConfig.width) / 2;
  roiConfig.y = (video.videoHeight - roiConfig.height) / 2;

  // Draw ROI rectangle
  ctx.strokeStyle = "lime";
  ctx.lineWidth = 3;
  ctx.setLineDash([5, 5]); // Dashed line for better visibility
  ctx.strokeRect(roiConfig.x, roiConfig.y, roiConfig.width, roiConfig.height);
  
  // Add ROI label
  ctx.fillStyle = "lime";
  ctx.font = "16px Arial";
  ctx.fillText("ROI", roiConfig.x + 5, roiConfig.y - 10);
  
  console.log("📦 ROI drawn at:", roiConfig.x, roiConfig.y, roiConfig.width, roiConfig.height);
}

// Initialize everything when DOM is loaded
document.addEventListener("DOMContentLoaded", () => {
  console.log("🚀 Ready - Camera can be started manually");
  
  // Hide stop button initially
  const stopButton = document.getElementById("stop-camera-btn");
  if (stopButton) stopButton.style.display = "none";
});

// Handle window resize to maintain ROI overlay
window.addEventListener('resize', () => {
  if (cameraActive) {
    setTimeout(setupROICanvas, 100);
  }
});