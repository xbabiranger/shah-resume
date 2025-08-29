import cv2
import numpy as np
import base64
import re
from flask import Flask, render_template, request, jsonify

app = Flask(__name__)

# -------------------------
# Color code mapping
# -------------------------
COLOR_CODES = {
    "black": 0, "brown": 1, "red": 2, "orange": 3,
    "yellow": 4, "green": 5, "blue": 6, "violet": 7,
    "gray": 8, "white": 9, "gold": -1, "silver": -2
}

# HSV color ranges for detection (refined for better accuracy)
COLOR_RANGES = {
    "black":   ([0, 0, 0], [180, 255, 50]),
    "brown":   ([8, 50, 20], [20, 255, 200]),
    "red":     ([0, 120, 70], [10, 255, 255]),
    "orange":  ([11, 100, 100], [25, 255, 255]),
    "yellow":  ([25, 100, 100], [35, 255, 255]),
    "green":   ([35, 80, 80], [85, 255, 255]),
    "blue":    ([85, 80, 80], [125, 255, 255]),
    "violet":  ([125, 80, 80], [150, 255, 255]),
    "gray":    ([0, 0, 50], [180, 30, 200]),
    "white":   ([0, 0, 200], [180, 30, 255]),
    "gold":    ([15, 80, 100], [35, 255, 255]),
    "silver":  ([0, 0, 150], [180, 50, 220])
}

# -------------------------
# Route: Homepage
# -------------------------
@app.route('/')
def index():
    return render_template('index.html')

# -------------------------
# NEW: Detect resistor bands in sequence
# -------------------------
def detect_resistor_bands(frame, num_bands=4):
    """
    Detect resistor color bands by scanning from left to right
    """
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    h, w = frame.shape[:2]
    
    # Divide the ROI into vertical strips to detect bands sequentially
    bands = []
    strip_width = w // num_bands
    
    for i in range(num_bands):
        # Define the strip area
        x_start = i * strip_width
        x_end = (i + 1) * strip_width if i < num_bands - 1 else w
        
        # Extract the strip
        strip = hsv[:, x_start:x_end]
        
        # Find the most dominant color in this strip
        detected_color = find_dominant_color(strip)
        
        if detected_color:
            bands.append(detected_color)
        else:
            # If no color detected, try to interpolate or use "unknown"
            bands.append("unknown")
    
    # Filter out consecutive unknowns and clean up the result
    cleaned_bands = []
    for band in bands:
        if band != "unknown":
            cleaned_bands.append(band)
    
    return cleaned_bands

def find_dominant_color(hsv_strip):
    """
    Find the most dominant color in a given HSV strip
    """
    best_color = None
    max_ratio = 0
    
    for color, (lower, upper) in COLOR_RANGES.items():
        lower_np = np.array(lower, dtype=np.uint8)
        upper_np = np.array(upper, dtype=np.uint8)
        
        # Handle red color wraparound (red spans 0-10 and 170-180)
        if color == "red":
            mask1 = cv2.inRange(hsv_strip, np.array([0, 120, 70]), np.array([10, 255, 255]))
            mask2 = cv2.inRange(hsv_strip, np.array([170, 120, 70]), np.array([180, 255, 255]))
            mask = cv2.bitwise_or(mask1, mask2)
        else:
            mask = cv2.inRange(hsv_strip, lower_np, upper_np)
        
        # Calculate the ratio of pixels matching this color
        ratio = cv2.countNonZero(mask) / mask.size
        
        # Update best color if this one has higher ratio
        if ratio > max_ratio and ratio > 0.1:  # Minimum 10% threshold
            max_ratio = ratio
            best_color = color
    
    return best_color

def calculate_resistor_value(colors):
    """
    Calculate resistor value from detected color bands
    """
    if len(colors) < 3:
        return "Not enough bands detected"
    
    try:
        # Handle different resistor types
        if len(colors) == 3:  # 3-band resistor
            d1 = COLOR_CODES.get(colors[0], 0)
            d2 = COLOR_CODES.get(colors[1], 0)
            multiplier_code = COLOR_CODES.get(colors[2], 0)
            
            if multiplier_code == -1:  # Gold
                multiplier = 0.1
            elif multiplier_code == -2:  # Silver
                multiplier = 0.01
            else:
                multiplier = 10 ** multiplier_code
                
            value = (d1 * 10 + d2) * multiplier
            tolerance = "±20%" if colors[2] == "silver" else "±10%" if colors[2] == "gold" else "±5%"
            
        elif len(colors) >= 4:  # 4-band or more
            d1 = COLOR_CODES.get(colors[0], 0)
            d2 = COLOR_CODES.get(colors[1], 0)
            d3 = COLOR_CODES.get(colors[2], 0)
            multiplier_code = COLOR_CODES.get(colors[3], 0)
            
            if multiplier_code == -1:  # Gold
                multiplier = 0.1
            elif multiplier_code == -2:  # Silver
                multiplier = 0.01
            else:
                multiplier = 10 ** multiplier_code
                
            value = (d1 * 100 + d2 * 10 + d3) * multiplier
            
            # Tolerance from 5th band if available
            if len(colors) >= 5:
                tolerance_map = {"brown": "±1%", "red": "±2%", "gold": "±5%", "silver": "±10%"}
                tolerance = tolerance_map.get(colors[4], "±5%")
            else:
                tolerance = "±5%"
        
        # Format the value nicely
        if value >= 1000000:
            return f"{value/1000000:.1f}MΩ {tolerance}"
        elif value >= 1000:
            return f"{value/1000:.1f}kΩ {tolerance}"
        else:
            return f"{value:.1f}Ω {tolerance}"
            
    except Exception as e:
        return f"Calculation error: {str(e)}"

# -------------------------
# Route: Process frame
# -------------------------
@app.route('/process_frame', methods=['POST'])
def process_frame():
    try:
        # Decode image
        data = request.get_json()
        img_data = re.sub('^data:image/.+;base64,', '', data['image'])
        img_bytes = base64.b64decode(img_data)
        nparr = np.frombuffer(img_bytes, np.uint8)
        frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

        # The ROI is already cropped from the frontend, so use the entire frame
        # Apply some preprocessing to improve detection
        frame = cv2.GaussianBlur(frame, (3, 3), 0)
        
        # Detect resistor bands in sequence
        colors = detect_resistor_bands(frame, num_bands=4)
        
        if len(colors) >= 3:
            resistor_value = calculate_resistor_value(colors)
        else:
            resistor_value = "No resistor detected"

        return jsonify({
            "value": resistor_value, 
            "bands": colors,
            "debug_info": f"Detected {len(colors)} bands"
        })

    except Exception as e:
        return jsonify({
            "value": f"Error: {str(e)}", 
            "bands": [],
            "debug_info": str(e)
        })

# -------------------------
# Run Flask app
# -------------------------
if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)