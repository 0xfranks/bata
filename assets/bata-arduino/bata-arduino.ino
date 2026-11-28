const int PIEZO_PIN = A0;
const int LED_PIN = LED_BUILTIN;
const int PAD_ID = 1;

const int THRESHOLD = 465;
const unsigned long COOLDOWN = 20;
const unsigned long PEAK_WINDOW = 10;
const unsigned long LED_DURATION = 50;

unsigned long lastHit = 0;
unsigned long ledOnTime = 0;
bool ledOn = false;

void setup() {
  Serial.begin(115200);

  pinMode(PIEZO_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);

  digitalWrite(LED_PIN, LOW);
}

void loop() {
  unsigned long now = millis();

  // Apagar LED después de 50 ms
  if (ledOn && now - ledOnTime >= LED_DURATION) {
    digitalWrite(LED_PIN, LOW);
    ledOn = false;
  }

  int value = analogRead(PIEZO_PIN);

  if (value > THRESHOLD &&
      (lastHit == 0 || now - lastHit >= COOLDOWN)) {

    int peak = value;
    unsigned long start = millis();

    // Medir intensidad máxima durante la ventana de pico
    while (millis() - start < PEAK_WINDOW) {
      int reading = analogRead(PIEZO_PIN);
      if (reading > peak) {
        peak = reading;
      }
    }

    lastHit = millis();

    // Encender LED
    digitalWrite(LED_PIN, HIGH);
    ledOnTime = lastHit;
    ledOn = true;

    // BATA,peak_window_ms,min_interval_ms. Se envía antes de cada golpe.
    Serial.print(F("BATA,"));
    Serial.print(PEAK_WINDOW);
    Serial.print(',');
    Serial.println(PEAK_WINDOW + COOLDOWN);

    // CSV: pad_id,intensity,timestamp_ms. El tiempo corresponde al inicio del golpe.
    Serial.print(PAD_ID);
    Serial.print(',');
    Serial.print(peak);
    Serial.print(',');
    Serial.println(start);
  }
}
