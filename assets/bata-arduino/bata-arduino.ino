const int PIEZO_PIN = A0;
const int LED_PIN = LED_BUILTIN;
const int PAD_ID = 1;

const int THRESHOLD = 465;
const unsigned long COOLDOWN = 80;
const unsigned long PEAK_WINDOW = 15;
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

  if (ledOn && now - ledOnTime >= LED_DURATION) {
    digitalWrite(LED_PIN, LOW);
    ledOn = false;
  }

  int value = analogRead(PIEZO_PIN);

  if (value > THRESHOLD &&
      (lastHit == 0 || now - lastHit >= COOLDOWN)) {

    int peak = value;
    unsigned long start = millis();

    while (millis() - start < PEAK_WINDOW) {
      int reading = analogRead(PIEZO_PIN);

      if (reading > peak) {
        peak = reading;
      }
    }

    lastHit = millis();

    digitalWrite(LED_PIN, HIGH);
    ledOnTime = lastHit;
    ledOn = true;

    // CSV: pad_id,intensity,timestamp_ms
    Serial.print(PAD_ID);
    Serial.print(',');
    Serial.print(peak);
    Serial.print(',');
    Serial.println(start);
  }
}