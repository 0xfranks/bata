const int PIEZO_PIN = A0;
const int LED_PIN = LED_BUILTIN;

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
  Serial.println("Piezo listo. Golpea el pad.");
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

    // Medir intensidad máxima durante 15 ms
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

    Serial.print("GOLPE | intensidad: ");
    Serial.print(peak);
    Serial.print("/1023 | tiempo: ");
    Serial.print(lastHit);
    Serial.println(" ms");
  }
}