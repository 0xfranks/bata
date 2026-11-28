const int PIEZO_PIN = A0;
const uint16_t THRESHOLD = 465;
const unsigned long SAMPLE_US = 200;
const uint16_t PRE_SAMPLES = 50;   // 10 ms antes del cruce
const uint16_t POST_SAMPLES = 550; // 110 ms después del cruce
const uint16_t SAMPLE_COUNT = PRE_SAMPLES + 1 + POST_SAMPLES;

uint16_t history[PRE_SAMPLES];
uint16_t capture[1 + POST_SAMPLES];
uint16_t nextHistory = 0;
uint16_t historyCount = 0;
unsigned long nextSampleUs;

void setup() {
  Serial.begin(115200);
  pinMode(PIEZO_PIN, INPUT);
  nextSampleUs = micros();
}

uint16_t samplePiezo() {
  while (static_cast<int32_t>(micros() - nextSampleUs) < 0) {
  }
  const uint16_t reading = analogRead(PIEZO_PIN);
  nextSampleUs += SAMPLE_US;
  return reading;
}

void loop() {
  const uint16_t reading = samplePiezo();
  if (historyCount < PRE_SAMPLES || reading <= THRESHOLD) {
    history[nextHistory] = reading;
    nextHistory = (nextHistory + 1) % PRE_SAMPLES;
    if (historyCount < PRE_SAMPLES) {
      ++historyCount;
    }
    return;
  }

  capture[0] = reading;
  for (uint16_t i = 1; i <= POST_SAMPLES; ++i) {
    capture[i] = samplePiezo();
  }

  // Transmitir después de muestrear para que el puerto serie no altere el intervalo.
  // Formato: PIEZO,intervalo_us,muestras_previas,umbral,cantidad,adc_0,adc_1,...
  Serial.print(F("PIEZO,"));
  Serial.print(SAMPLE_US);
  Serial.print(',');
  Serial.print(PRE_SAMPLES);
  Serial.print(',');
  Serial.print(THRESHOLD);
  Serial.print(',');
  Serial.print(SAMPLE_COUNT);
  for (uint16_t i = 0; i < PRE_SAMPLES; ++i) {
    Serial.print(',');
    Serial.print(history[(nextHistory + i) % PRE_SAMPLES]);
  }
  for (uint16_t i = 0; i <= POST_SAMPLES; ++i) {
    Serial.print(',');
    Serial.print(capture[i]);
  }
  Serial.println();
  Serial.flush();

  nextHistory = 0;
  historyCount = 0;
  nextSampleUs = micros();
}
