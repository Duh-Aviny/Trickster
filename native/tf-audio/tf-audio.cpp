// tf-audio — componente nativo de som do Trickster (Windows).
//
// Captura o som de aplicativos específicos usando o WASAPI Process Loopback
// (Windows 10 build 20348+ / Windows 11) e lista dispositivos e sessões de áudio.
// Programa de linha de comando: escreve resultados em JSON na saída padrão.
//
//   tf-audio version
//   tf-audio devices
//   tf-audio sessions
//   tf-audio capture --mode include|exclude --pids 1234,5678 --seconds 4 --out C:\x.wav [--tone 1234]
//   tf-audio stream --pids 1234,5678
//
// "stream" (Etapa 5): captura sem parar o som dos aplicativos indicados, mistura e escreve na
// saída padrão como PCM cru (48 kHz, estéreo, 16 bits, little-endian), em pedaços de 10 ms e
// no ritmo do relógio (silêncio quando ninguém toca). Mensagens de situação vão para a saída
// de erro, uma por linha, em JSON. Termina quando a entrada padrão fecha (o programa que o
// abriu saiu) ou recebe a linha "quit" — nunca fica órfão.
//
// Segurança: não abre rede, não lê arquivos do usuário; só grava o WAV no caminho indicado.

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objbase.h>
#include <mmsystem.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <audiopolicy.h>
#include <functiondiscoverykeys_devpkey.h>
#include <propidl.h>

#include <fcntl.h>
#include <io.h>

#include <atomic>
#include <cmath>
#include <deque>
#include <mutex>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

// ── Declarações que faltam nos cabeçalhos do mingw (audioclientactivationparams.h) ──
typedef enum TF_AUDIOCLIENT_ACTIVATION_TYPE {
  TF_ACTIVATION_TYPE_DEFAULT = 0,
  TF_ACTIVATION_TYPE_PROCESS_LOOPBACK = 1
} TF_AUDIOCLIENT_ACTIVATION_TYPE;

typedef enum TF_PROCESS_LOOPBACK_MODE {
  TF_LOOPBACK_INCLUDE_TARGET_PROCESS_TREE = 0,
  TF_LOOPBACK_EXCLUDE_TARGET_PROCESS_TREE = 1
} TF_PROCESS_LOOPBACK_MODE;

typedef struct TF_AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
  DWORD TargetProcessId;
  TF_PROCESS_LOOPBACK_MODE ProcessLoopbackMode;
} TF_AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS;

typedef struct TF_AUDIOCLIENT_ACTIVATION_PARAMS {
  TF_AUDIOCLIENT_ACTIVATION_TYPE ActivationType;
  union {
    TF_AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS ProcessLoopbackParams;
  };
} TF_AUDIOCLIENT_ACTIVATION_PARAMS;

// IAudioMeterInformation só está declarado de forma incompleta no mingw: declaração própria
// com a mesma tabela de métodos (ordem oficial da Microsoft).
struct TFAudioMeter : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE GetPeakValue(float* peak) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetMeteringChannelCount(UINT* count) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetChannelsPeakValues(UINT32 count, float* peaks) = 0;
  virtual HRESULT STDMETHODCALLTYPE QueryHardwareSupport(DWORD* mask) = 0;
};

static const wchar_t* kProcessLoopbackDevice = L"VAD\\Process_Loopback";

// GUIDs (definidos aqui para não depender de bibliotecas de GUID).
static const GUID TF_CLSID_MMDeviceEnumerator = {0xBCDE0395, 0xE52F, 0x467C, {0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}};
static const GUID TF_IID_IMMDeviceEnumerator = {0xA95664D2, 0x9614, 0x4F35, {0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}};
static const GUID TF_IID_IAudioClient = {0x1CB9AD4C, 0xDBFA, 0x4C32, {0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2}};
static const GUID TF_IID_IAudioCaptureClient = {0xC8ADBD64, 0xE71E, 0x48A0, {0xA4, 0xDE, 0x18, 0x5C, 0x39, 0x5C, 0xD3, 0x17}};
static const GUID TF_IID_IAudioSessionManager2 = {0x77AA99A0, 0x1BD6, 0x484F, {0x8B, 0xC7, 0x2C, 0x65, 0x4C, 0x9A, 0x9B, 0x6F}};
static const GUID TF_IID_IAudioSessionControl2 = {0xBFB7FF88, 0x7239, 0x4FC9, {0x8F, 0xA2, 0x07, 0xC9, 0x50, 0xBE, 0x9C, 0x6D}};
static const GUID TF_IID_IAudioMeterInformation = {0xC02216F6, 0x8C67, 0x4B5B, {0x9D, 0x00, 0xD0, 0x08, 0xE7, 0x3E, 0x00, 0x64}};
static const GUID TF_IID_IActivateAudioInterfaceCompletionHandler = {0x41D949AB, 0x9862, 0x444A, {0x80, 0xF6, 0xC2, 0x61, 0x33, 0x4D, 0xA5, 0xEB}};
static const GUID TF_IID_IAgileObject = {0x94EA2B94, 0xE9CC, 0x49E0, {0xC0, 0xFF, 0xEE, 0x64, 0xCA, 0x8F, 0x5B, 0x90}};
static const GUID TF_IID_IUnknown = {0x00000000, 0x0000, 0x0000, {0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}};

static const int kSampleRate = 48000;
static const int kChannels = 2;

// ── Utilidades ───────────────────────────────────────────────────────────────
template <class T> static void SafeRelease(T*& p) {
  if (p) {
    p->Release();
    p = nullptr;
  }
}

static std::string ToUtf8(const wchar_t* w) {
  if (!w) return "";
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
  if (n <= 1) return "";
  std::string s(static_cast<size_t>(n - 1), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr);
  return s;
}

static std::string JsonEscape(const std::string& s) {
  std::string o;
  o.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof buf, "\\u%04x", c);
          o += buf;
        } else {
          o += static_cast<char>(c);
        }
    }
  }
  return o;
}

static std::string Q(const std::string& s) { return "\"" + JsonEscape(s) + "\""; }

static std::string Hex(HRESULT hr) {
  char buf[16];
  std::snprintf(buf, sizeof buf, "0x%08lX", static_cast<unsigned long>(hr));
  return buf;
}

static void Fail(const std::string& what, HRESULT hr) {
  std::printf("{\"ok\":false,\"error\":%s,\"hr\":%s}\n", Q(what).c_str(), Q(Hex(hr)).c_str());
  std::fflush(stdout);
}

static std::string ProcessPath(DWORD pid) {
  if (pid == 0) return "";
  HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!h) return "";
  wchar_t buf[MAX_PATH * 2];
  DWORD size = static_cast<DWORD>(sizeof(buf) / sizeof(buf[0]));
  std::string out;
  if (QueryFullProcessImageNameW(h, 0, buf, &size)) out = ToUtf8(buf);
  CloseHandle(h);
  return out;
}

// Nome "bonito" do programa (FileDescription das propriedades do .exe), ex.: "Google Chrome".
// Vazio se o arquivo não tiver essa informação.
static std::string FileDescription(DWORD pid) {
  if (pid == 0) return "";
  HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!h) return "";
  wchar_t path[MAX_PATH * 2];
  DWORD size = static_cast<DWORD>(sizeof(path) / sizeof(path[0]));
  BOOL ok = QueryFullProcessImageNameW(h, 0, path, &size);
  CloseHandle(h);
  if (!ok) return "";
  DWORD dummy = 0;
  DWORD len = GetFileVersionInfoSizeW(path, &dummy);
  if (len == 0 || len > 4 * 1024 * 1024) return "";
  std::vector<unsigned char> data(len);
  if (!GetFileVersionInfoW(path, 0, len, data.data())) return "";
  struct LangCp { WORD lang; WORD cp; };
  LangCp* tr = nullptr;
  UINT trLen = 0;
  std::vector<std::wstring> keys;
  if (VerQueryValueW(data.data(), L"\\VarFileInfo\\Translation", reinterpret_cast<void**>(&tr), &trLen) && tr) {
    for (UINT i = 0; i < trLen / sizeof(LangCp) && i < 4; i++) {
      wchar_t k[64];
      std::swprintf(k, 64, L"\\StringFileInfo\\%04x%04x\\FileDescription", tr[i].lang, tr[i].cp);
      keys.push_back(k);
    }
  }
  keys.push_back(L"\\StringFileInfo\\040904b0\\FileDescription");
  keys.push_back(L"\\StringFileInfo\\040904e4\\FileDescription");
  for (const auto& k : keys) {
    wchar_t* val = nullptr;
    UINT vlen = 0;
    if (VerQueryValueW(data.data(), k.c_str(), reinterpret_cast<void**>(&val), &vlen) && val && vlen > 1) {
      std::string out = ToUtf8(val);
      while (!out.empty() && (out.back() == ' ' || out.back() == '\0')) out.pop_back();
      if (out.size() > 80) out.resize(80);
      if (!out.empty()) return out;
    }
  }
  return "";
}

static std::string BaseName(const std::string& path) {
  size_t p = path.find_last_of("\\/");
  return p == std::string::npos ? path : path.substr(p + 1);
}

static std::string DeviceName(IMMDevice* dev) {
  IPropertyStore* props = nullptr;
  std::string name;
  if (SUCCEEDED(dev->OpenPropertyStore(STGM_READ, &props))) {
    PROPVARIANT pv;
    PropVariantInit(&pv);
    if (SUCCEEDED(props->GetValue(PKEY_Device_FriendlyName, &pv)) && pv.vt == VT_LPWSTR) name = ToUtf8(pv.pwszVal);
    PropVariantClear(&pv);
    props->Release();
  }
  return name;
}

static std::string DeviceId(IMMDevice* dev) {
  LPWSTR id = nullptr;
  std::string s;
  if (SUCCEEDED(dev->GetId(&id)) && id) {
    s = ToUtf8(id);
    CoTaskMemFree(id);
  }
  return s;
}

// ── Comando: devices ─────────────────────────────────────────────────────────
static int CmdDevices() {
  IMMDeviceEnumerator* en = nullptr;
  HRESULT hr = CoCreateInstance(TF_CLSID_MMDeviceEnumerator, nullptr, CLSCTX_ALL, TF_IID_IMMDeviceEnumerator,
                                reinterpret_cast<void**>(&en));
  if (FAILED(hr)) {
    Fail("CoCreateInstance(MMDeviceEnumerator)", hr);
    return 1;
  }
  std::string out = "{\"ok\":true";
  const EDataFlow flows[2] = {eRender, eCapture};
  const char* names[2] = {"render", "capture"};
  for (int f = 0; f < 2; f++) {
    std::string defId;
    IMMDevice* def = nullptr;
    if (SUCCEEDED(en->GetDefaultAudioEndpoint(flows[f], eConsole, &def))) {
      defId = DeviceId(def);
      def->Release();
    }
    out += std::string(",\"") + names[f] + "\":[";
    IMMDeviceCollection* col = nullptr;
    UINT count = 0;
    if (SUCCEEDED(en->EnumAudioEndpoints(flows[f], DEVICE_STATE_ACTIVE, &col)) && SUCCEEDED(col->GetCount(&count))) {
      for (UINT i = 0; i < count; i++) {
        IMMDevice* d = nullptr;
        if (FAILED(col->Item(i, &d))) continue;
        std::string id = DeviceId(d);
        if (i) out += ",";
        out += "{\"name\":" + Q(DeviceName(d)) + ",\"default\":" + (id == defId ? "true" : "false") + "}";
        d->Release();
      }
    }
    SafeRelease(col);
    out += "]";
  }
  out += "}";
  en->Release();
  std::printf("%s\n", out.c_str());
  return 0;
}

// ── Comando: sessions ────────────────────────────────────────────────────────
static int CmdSessions() {
  IMMDeviceEnumerator* en = nullptr;
  HRESULT hr = CoCreateInstance(TF_CLSID_MMDeviceEnumerator, nullptr, CLSCTX_ALL, TF_IID_IMMDeviceEnumerator,
                                reinterpret_cast<void**>(&en));
  if (FAILED(hr)) {
    Fail("CoCreateInstance(MMDeviceEnumerator)", hr);
    return 1;
  }
  std::string out = "{\"ok\":true,\"sessions\":[";
  bool first = true;
  IMMDeviceCollection* col = nullptr;
  UINT count = 0;
  if (SUCCEEDED(en->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &col)) && SUCCEEDED(col->GetCount(&count))) {
    for (UINT i = 0; i < count; i++) {
      IMMDevice* d = nullptr;
      if (FAILED(col->Item(i, &d))) continue;
      std::string devName = DeviceName(d);
      IAudioSessionManager2* mgr = nullptr;
      if (SUCCEEDED(d->Activate(TF_IID_IAudioSessionManager2, CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&mgr)))) {
        IAudioSessionEnumerator* se = nullptr;
        int n = 0;
        if (SUCCEEDED(mgr->GetSessionEnumerator(&se)) && SUCCEEDED(se->GetCount(&n))) {
          for (int k = 0; k < n; k++) {
            IAudioSessionControl* c = nullptr;
            if (FAILED(se->GetSession(k, &c))) continue;
            IAudioSessionControl2* c2 = nullptr;
            if (SUCCEEDED(c->QueryInterface(TF_IID_IAudioSessionControl2, reinterpret_cast<void**>(&c2)))) {
              DWORD pid = 0;
              c2->GetProcessId(&pid);
              AudioSessionState st = AudioSessionStateInactive;
              c2->GetState(&st);
              bool sys = c2->IsSystemSoundsSession() == S_OK;
              float peak = 0.f;
              TFAudioMeter* meter = nullptr;
              if (SUCCEEDED(c->QueryInterface(TF_IID_IAudioMeterInformation, reinterpret_cast<void**>(&meter)))) {
                meter->GetPeakValue(&peak);
                meter->Release();
              }
              std::string path = ProcessPath(pid);
              const char* state = st == AudioSessionStateActive ? "active" : (st == AudioSessionStateExpired ? "expired" : "inactive");
              char peakBuf[32];
              std::snprintf(peakBuf, sizeof peakBuf, "%.4f", static_cast<double>(peak));
              if (!first) out += ",";
              first = false;
              out += "{\"pid\":" + std::to_string(pid) + ",\"exe\":" + Q(BaseName(path)) + ",\"path\":" + Q(path) +
                     ",\"desc\":" + Q(FileDescription(pid)) + ",\"device\":" + Q(devName) + ",\"state\":\"" + state + "\",\"system\":" + (sys ? "true" : "false") +
                     ",\"peak\":" + peakBuf + "}";
              c2->Release();
            }
            c->Release();
          }
        }
        SafeRelease(se);
        mgr->Release();
      }
      d->Release();
    }
  }
  SafeRelease(col);
  en->Release();
  out += "]}";
  std::printf("%s\n", out.c_str());
  return 0;
}

// ── Ativação assíncrona do Process Loopback ──────────────────────────────────
class ActivationHandler final : public IActivateAudioInterfaceCompletionHandler {
 public:
  ActivationHandler() : refs_(1), done_(CreateEventW(nullptr, TRUE, FALSE, nullptr)) {}
  virtual ~ActivationHandler() {
    if (done_) CloseHandle(done_);
    SafeRelease(client_);
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    if (IsEqualGUID(riid, TF_IID_IUnknown) || IsEqualGUID(riid, TF_IID_IActivateAudioInterfaceCompletionHandler) ||
        IsEqualGUID(riid, TF_IID_IAgileObject)) {
      *ppv = static_cast<IActivateAudioInterfaceCompletionHandler*>(this);
      AddRef();
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG r = --refs_;
    if (r == 0) delete this;
    return r;
  }
  HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation* op) override {
    HRESULT activateHr = E_FAIL;
    IUnknown* unk = nullptr;
    HRESULT hr = op->GetActivateResult(&activateHr, &unk);
    if (SUCCEEDED(hr) && SUCCEEDED(activateHr) && unk) {
      hr = unk->QueryInterface(TF_IID_IAudioClient, reinterpret_cast<void**>(&client_));
    }
    result_ = FAILED(hr) ? hr : activateHr;
    SafeRelease(unk);
    SetEvent(done_);
    return S_OK;
  }
  HANDLE done() const { return done_; }
  HRESULT result() const { return result_; }
  IAudioClient* TakeClient() {
    IAudioClient* c = client_;
    client_ = nullptr;
    return c;
  }

 private:
  std::atomic<ULONG> refs_;
  HANDLE done_;
  HRESULT result_ = E_PENDING;
  IAudioClient* client_ = nullptr;
};

struct CaptureResult {
  DWORD pid = 0;
  HRESULT hr = S_OK;
  std::string step;
  std::vector<int16_t> samples;  // intercalado L/R
  int packets = 0;
  int silentPackets = 0;
};

static void CaptureThread(DWORD pid, TF_PROCESS_LOOPBACK_MODE mode, int seconds, CaptureResult* res) {
  res->pid = pid;
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  IAudioClient* client = nullptr;
  IAudioCaptureClient* cap = nullptr;
  HANDLE evt = nullptr;
  ActivationHandler* handler = new ActivationHandler();
  IActivateAudioInterfaceAsyncOperation* op = nullptr;

  do {
    TF_AUDIOCLIENT_ACTIVATION_PARAMS params = {};
    params.ActivationType = TF_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = pid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = mode;
    PROPVARIANT pv;
    PropVariantInit(&pv);
    pv.vt = VT_BLOB;
    pv.blob.cbSize = sizeof(params);
    pv.blob.pBlobData = reinterpret_cast<BYTE*>(&params);

    res->step = "ActivateAudioInterfaceAsync";
    res->hr = ActivateAudioInterfaceAsync(kProcessLoopbackDevice, TF_IID_IAudioClient, &pv, handler, &op);
    if (FAILED(res->hr)) break;
    if (WaitForSingleObject(handler->done(), 5000) != WAIT_OBJECT_0) {
      res->step = "ActivateCompleted(timeout)";
      res->hr = HRESULT_FROM_WIN32(ERROR_TIMEOUT);
      break;
    }
    res->step = "ActivateCompleted";
    res->hr = handler->result();
    if (FAILED(res->hr)) break;
    client = handler->TakeClient();

    WAVEFORMATEX fmt = {};
    fmt.wFormatTag = WAVE_FORMAT_PCM;
    fmt.nChannels = kChannels;
    fmt.nSamplesPerSec = kSampleRate;
    fmt.wBitsPerSample = 16;
    fmt.nBlockAlign = static_cast<WORD>(fmt.nChannels * fmt.wBitsPerSample / 8);
    fmt.nAvgBytesPerSec = fmt.nSamplesPerSec * fmt.nBlockAlign;

    res->step = "IAudioClient::Initialize";
    res->hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                                 AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                                     AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                                 2000000 /* 200 ms */, 0, &fmt, nullptr);
    if (FAILED(res->hr)) break;

    evt = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    res->step = "SetEventHandle";
    res->hr = client->SetEventHandle(evt);
    if (FAILED(res->hr)) break;
    res->step = "GetService(IAudioCaptureClient)";
    res->hr = client->GetService(TF_IID_IAudioCaptureClient, reinterpret_cast<void**>(&cap));
    if (FAILED(res->hr)) break;
    res->step = "Start";
    res->hr = client->Start();
    if (FAILED(res->hr)) break;

    res->samples.reserve(static_cast<size_t>(kSampleRate * kChannels * (seconds + 1)));
    const ULONGLONG deadline = GetTickCount64() + static_cast<ULONGLONG>(seconds) * 1000ULL;
    res->step = "capture";
    while (GetTickCount64() < deadline) {
      WaitForSingleObject(evt, 100);
      UINT32 next = 0;
      while (SUCCEEDED(cap->GetNextPacketSize(&next)) && next > 0) {
        BYTE* data = nullptr;
        UINT32 frames = 0;
        DWORD flags = 0;
        HRESULT hr = cap->GetBuffer(&data, &frames, &flags, nullptr, nullptr);
        if (FAILED(hr)) {
          res->hr = hr;
          res->step = "GetBuffer";
          break;
        }
        res->packets++;
        const size_t n = static_cast<size_t>(frames) * kChannels;
        if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) || !data) {
          res->silentPackets++;
          res->samples.insert(res->samples.end(), n, 0);
        } else {
          const int16_t* s = reinterpret_cast<const int16_t*>(data);
          res->samples.insert(res->samples.end(), s, s + n);
        }
        cap->ReleaseBuffer(frames);
      }
      if (FAILED(res->hr)) break;
    }
    client->Stop();
    if (SUCCEEDED(res->hr)) res->step = "done";
  } while (false);

  SafeRelease(cap);
  SafeRelease(client);
  SafeRelease(op);
  if (evt) CloseHandle(evt);
  handler->Release();
  CoUninitialize();
}

static bool WriteWav(const std::wstring& path, const std::vector<int16_t>& samples) {
  FILE* f = _wfopen(path.c_str(), L"wb");
  if (!f) return false;
  const uint32_t dataBytes = static_cast<uint32_t>(samples.size() * sizeof(int16_t));
  const uint32_t byteRate = kSampleRate * kChannels * 2;
  const uint16_t blockAlign = kChannels * 2;
  auto w32 = [&](uint32_t v) { std::fwrite(&v, 4, 1, f); };
  auto w16 = [&](uint16_t v) { std::fwrite(&v, 2, 1, f); };
  std::fwrite("RIFF", 1, 4, f);
  w32(36 + dataBytes);
  std::fwrite("WAVEfmt ", 1, 8, f);
  w32(16);
  w16(1);
  w16(kChannels);
  w32(kSampleRate);
  w32(byteRate);
  w16(blockAlign);
  w16(16);
  std::fwrite("data", 1, 4, f);
  w32(dataBytes);
  if (!samples.empty()) std::fwrite(samples.data(), sizeof(int16_t), samples.size(), f);
  std::fclose(f);
  return true;
}

static void Levels(const std::vector<int16_t>& s, double& peak, double& rms) {
  peak = 0;
  double acc = 0;
  for (int16_t v : s) {
    double x = v / 32768.0;
    peak = std::max(peak, std::fabs(x));
    acc += x * x;
  }
  rms = s.empty() ? 0 : std::sqrt(acc / static_cast<double>(s.size()));
}

// Fração da energia que está na frequência do tom de teste (Goertzel sobre o canal esquerdo).
static double ToneRatio(const std::vector<int16_t>& s, double freq) {
  const size_t frames = s.size() / kChannels;
  if (frames < 1024) return 0;
  const double k = 2.0 * std::cos(2.0 * 3.14159265358979323846 * freq / kSampleRate);
  const size_t block = 4800;  // 100 ms
  double toneEnergy = 0, total = 0;
  for (size_t start = 0; start + block <= frames; start += block) {
    double s1 = 0, s2 = 0, e = 0;
    for (size_t i = 0; i < block; i++) {
      double x = s[(start + i) * kChannels] / 32768.0;
      e += x * x;
      double s0 = x + k * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    double power = s1 * s1 + s2 * s2 - k * s1 * s2;  // ~ (A*N/2)^2
    toneEnergy += 2.0 * power / static_cast<double>(block);
    total += e;
  }
  return total <= 1e-12 ? 0 : std::min(1.0, toneEnergy / total);
}

static int CmdCapture(int argc, wchar_t** argv) {
  std::wstring mode = L"include", pidsArg, out;
  int seconds = 4;
  double tone = 0;
  for (int i = 2; i + 1 < argc; i += 2) {
    std::wstring k = argv[i], v = argv[i + 1];
    if (k == L"--mode") mode = v;
    else if (k == L"--pids") pidsArg = v;
    else if (k == L"--seconds") seconds = _wtoi(v.c_str());
    else if (k == L"--out") out = v;
    else if (k == L"--tone") tone = _wtof(v.c_str());
  }
  if (seconds < 1 || seconds > 30) seconds = 4;
  std::vector<DWORD> pids;
  size_t pos = 0;
  while (pos <= pidsArg.size()) {
    size_t comma = pidsArg.find(L',', pos);
    std::wstring part = pidsArg.substr(pos, comma == std::wstring::npos ? std::wstring::npos : comma - pos);
    DWORD p = static_cast<DWORD>(_wtoi(part.c_str()));
    if (p) pids.push_back(p);
    if (comma == std::wstring::npos) break;
    pos = comma + 1;
  }
  const bool exclude = mode == L"exclude";
  if (pids.empty() || (exclude && pids.size() != 1) || pids.size() > 16) {
    Fail("parametros invalidos (include: 1-16 pids; exclude: exatamente 1 pid)", E_INVALIDARG);
    return 1;
  }

  std::vector<CaptureResult> results(pids.size());
  std::vector<std::thread> threads;
  for (size_t i = 0; i < pids.size(); i++) {
    threads.emplace_back(CaptureThread, pids[i],
                         exclude ? TF_LOOPBACK_EXCLUDE_TARGET_PROCESS_TREE : TF_LOOPBACK_INCLUDE_TARGET_PROCESS_TREE,
                         seconds, &results[i]);
  }
  for (auto& t : threads) t.join();

  // Mistura (soma com limite).
  size_t maxLen = 0;
  for (auto& r : results) maxLen = std::max(maxLen, r.samples.size());
  std::vector<int16_t> mix(maxLen, 0);
  for (size_t i = 0; i < maxLen; i++) {
    int32_t acc = 0;
    for (auto& r : results)
      if (i < r.samples.size()) acc += r.samples[i];
    mix[i] = static_cast<int16_t>(std::max(-32768, std::min(32767, acc)));
  }

  bool wrote = false;
  if (!out.empty()) wrote = WriteWav(out, mix);

  double mixPeak, mixRms;
  Levels(mix, mixPeak, mixRms);
  std::string o = "{\"ok\":true,\"mode\":" + Q(exclude ? "exclude" : "include") + ",\"seconds\":" + std::to_string(seconds) +
                  ",\"captures\":[";
  bool allOk = true;
  for (size_t i = 0; i < results.size(); i++) {
    auto& r = results[i];
    double p, rm;
    Levels(r.samples, p, rm);
    char buf[256];
    std::snprintf(buf, sizeof buf, ",\"frames\":%zu,\"packets\":%d,\"silentPackets\":%d,\"peak\":%.4f,\"rms\":%.5f}",
                  r.samples.size() / kChannels, r.packets, r.silentPackets, p, rm);
    if (i) o += ",";
    o += "{\"pid\":" + std::to_string(r.pid) + ",\"exe\":" + Q(BaseName(ProcessPath(r.pid))) + ",\"step\":" + Q(r.step) +
         ",\"hr\":" + Q(Hex(r.hr)) + buf;
    if (FAILED(r.hr)) allOk = false;
  }
  char tail[256];
  std::snprintf(tail, sizeof tail, "],\"allOk\":%s,\"mixPeak\":%.4f,\"mixRms\":%.5f,\"toneRatio\":%.4f,\"wav\":%s}",
                allOk ? "true" : "false", mixPeak, mixRms, tone > 0 ? ToneRatio(mix, tone) : 0.0, wrote ? "true" : "false");
  o += tail;
  std::printf("%s\n", o.c_str());
  return allOk ? 0 : 2;
}


// ── Comando: stream (captura contínua) ───────────────────────────────────────
struct StreamSource {
  DWORD pid = 0;
  std::mutex mu;
  std::deque<int16_t> buf;  // intercalado L/R
  std::atomic<bool> failed{false};
  bool primed = false;  // já juntou o colchão de 30 ms (evita estalos quando o som chega aos trancos)
};

static std::atomic<bool> g_stop{false};

static void Status(const std::string& json) {
  std::fprintf(stderr, "%s\n", json.c_str());
  std::fflush(stderr);
}

// Mantém no máximo 200 ms guardados por aplicativo (evita atraso crescente).
static const size_t kMaxBufferedSamples = static_cast<size_t>(kSampleRate / 5) * kChannels;

static void StreamCaptureThread(StreamSource* src) {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  IAudioClient* client = nullptr;
  IAudioCaptureClient* cap = nullptr;
  HANDLE evt = nullptr;
  ActivationHandler* handler = new ActivationHandler();
  IActivateAudioInterfaceAsyncOperation* op = nullptr;
  std::string step;
  HRESULT hr = S_OK;
  do {
    TF_AUDIOCLIENT_ACTIVATION_PARAMS params = {};
    params.ActivationType = TF_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = src->pid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = TF_LOOPBACK_INCLUDE_TARGET_PROCESS_TREE;
    PROPVARIANT pv;
    PropVariantInit(&pv);
    pv.vt = VT_BLOB;
    pv.blob.cbSize = sizeof(params);
    pv.blob.pBlobData = reinterpret_cast<BYTE*>(&params);
    step = "ActivateAudioInterfaceAsync";
    hr = ActivateAudioInterfaceAsync(kProcessLoopbackDevice, TF_IID_IAudioClient, &pv, handler, &op);
    if (FAILED(hr)) break;
    if (WaitForSingleObject(handler->done(), 5000) != WAIT_OBJECT_0) {
      step = "ActivateCompleted(timeout)";
      hr = HRESULT_FROM_WIN32(ERROR_TIMEOUT);
      break;
    }
    step = "ActivateCompleted";
    hr = handler->result();
    if (FAILED(hr)) break;
    client = handler->TakeClient();
    WAVEFORMATEX fmt = {};
    fmt.wFormatTag = WAVE_FORMAT_PCM;
    fmt.nChannels = kChannels;
    fmt.nSamplesPerSec = kSampleRate;
    fmt.wBitsPerSample = 16;
    fmt.nBlockAlign = static_cast<WORD>(fmt.nChannels * fmt.wBitsPerSample / 8);
    fmt.nAvgBytesPerSec = fmt.nSamplesPerSec * fmt.nBlockAlign;
    step = "IAudioClient::Initialize";
    hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                            AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                                AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                            200000 /* 20 ms */, 0, &fmt, nullptr);
    if (FAILED(hr)) break;
    evt = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    step = "SetEventHandle";
    hr = client->SetEventHandle(evt);
    if (FAILED(hr)) break;
    step = "GetService(IAudioCaptureClient)";
    hr = client->GetService(TF_IID_IAudioCaptureClient, reinterpret_cast<void**>(&cap));
    if (FAILED(hr)) break;
    step = "Start";
    hr = client->Start();
    if (FAILED(hr)) break;
    Status("{\"event\":\"capturing\",\"pid\":" + std::to_string(src->pid) + "}");
    step = "capture";
    while (!g_stop.load()) {
      WaitForSingleObject(evt, 50);
      UINT32 next = 0;
      while (SUCCEEDED(cap->GetNextPacketSize(&next)) && next > 0) {
        BYTE* data = nullptr;
        UINT32 frames = 0;
        DWORD flags = 0;
        hr = cap->GetBuffer(&data, &frames, &flags, nullptr, nullptr);
        if (FAILED(hr)) {
          step = "GetBuffer";
          break;
        }
        const size_t n = static_cast<size_t>(frames) * kChannels;
        {
          std::lock_guard<std::mutex> lock(src->mu);
          if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) || !data) {
            src->buf.insert(src->buf.end(), n, 0);
          } else {
            const int16_t* p = reinterpret_cast<const int16_t*>(data);
            src->buf.insert(src->buf.end(), p, p + n);
          }
          while (src->buf.size() > kMaxBufferedSamples) src->buf.pop_front();
        }
        cap->ReleaseBuffer(frames);
      }
      if (FAILED(hr)) break;
    }
    client->Stop();
  } while (false);
  if (FAILED(hr)) {
    src->failed = true;
    Status("{\"event\":\"error\",\"pid\":" + std::to_string(src->pid) + ",\"step\":" + Q(step) + ",\"hr\":" + Q(Hex(hr)) + "}");
  }
  SafeRelease(cap);
  SafeRelease(client);
  SafeRelease(op);
  if (evt) CloseHandle(evt);
  handler->Release();
  CoUninitialize();
}

static void StdinWatcher() {
  char line[128];
  while (std::fgets(line, sizeof line, stdin)) {
    if (std::strncmp(line, "quit", 4) == 0) break;
  }
  g_stop = true;  // entrada fechou (programa que abriu saiu) ou pediu para sair
}

static int CmdStream(int argc, wchar_t** argv) {
  std::wstring pidsArg;
  for (int i = 2; i + 1 < argc; i += 2) {
    if (std::wstring(argv[i]) == L"--pids") pidsArg = argv[i + 1];
  }
  std::vector<DWORD> pids;
  size_t pos = 0;
  while (pos <= pidsArg.size()) {
    size_t comma = pidsArg.find(L',', pos);
    std::wstring part = pidsArg.substr(pos, comma == std::wstring::npos ? std::wstring::npos : comma - pos);
    DWORD p = static_cast<DWORD>(_wtoi(part.c_str()));
    if (p) pids.push_back(p);
    if (comma == std::wstring::npos) break;
    pos = comma + 1;
  }
  if (pids.empty() || pids.size() > 16) {
    Fail("parametros invalidos (1-16 pids)", E_INVALIDARG);
    return 1;
  }
  _setmode(_fileno(stdout), _O_BINARY);

  std::vector<StreamSource*> sources;
  std::vector<std::thread> threads;
  for (DWORD pid : pids) {
    StreamSource* s = new StreamSource();
    s->pid = pid;
    sources.push_back(s);
  }
  for (StreamSource* s : sources) threads.emplace_back(StreamCaptureThread, s);
  std::thread watcher(StdinWatcher);
  watcher.detach();

  // Mistura no ritmo do relógio: a cada 10 ms escreve 480 quadros (silêncio se ninguém tocou).
  const int kChunkFrames = kSampleRate / 100;
  std::vector<int32_t> acc(static_cast<size_t>(kChunkFrames) * kChannels);
  std::vector<int16_t> out(acc.size());
  LARGE_INTEGER freq, start, now;
  QueryPerformanceFrequency(&freq);
  QueryPerformanceCounter(&start);
  long long written = 0;  // quadros já escritos
  timeBeginPeriod(1);
  while (!g_stop.load()) {
    QueryPerformanceCounter(&now);
    const long long due = (now.QuadPart - start.QuadPart) * kSampleRate / freq.QuadPart;
    if (due - written < kChunkFrames) {
      Sleep(2);
      continue;
    }
    // Ficou muito para trás (computador travou): pula em vez de acumular atraso.
    if (due - written > kChunkFrames * 20) written = due - kChunkFrames;
    std::fill(acc.begin(), acc.end(), 0);
    for (StreamSource* s : sources) {
      std::lock_guard<std::mutex> lock(s->mu);
      if (!s->primed && s->buf.size() >= acc.size() * 3) s->primed = true;
      if (!s->primed) continue;
      if (s->buf.empty()) {
        s->primed = false;
        continue;
      }
      const size_t n = std::min(acc.size(), s->buf.size());
      for (size_t i = 0; i < n; i++) acc[i] += s->buf[i];
      s->buf.erase(s->buf.begin(), s->buf.begin() + static_cast<std::ptrdiff_t>(n));
    }
    for (size_t i = 0; i < acc.size(); i++) out[i] = static_cast<int16_t>(std::max(-32768, std::min(32767, acc[i])));
    if (std::fwrite(out.data(), sizeof(int16_t), out.size(), stdout) != out.size()) break;  // ninguém lendo
    std::fflush(stdout);
    written += kChunkFrames;
  }
  timeEndPeriod(1);
  g_stop = true;
  for (auto& t : threads) t.join();
  for (StreamSource* s : sources) delete s;
  return 0;
}

int wmain(int argc, wchar_t** argv) {
  if (argc < 2) {
    std::printf("{\"ok\":false,\"error\":\"uso: tf-audio version|devices|sessions|capture ...\"}\n");
    return 1;
  }
  HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  if (FAILED(hr)) {
    Fail("CoInitializeEx", hr);
    return 1;
  }
  std::wstring cmd = argv[1];
  int rc = 1;
  if (cmd == L"version") {
    OSVERSIONINFOEXW vi = {};
    vi.dwOSVersionInfoSize = sizeof vi;
    // RtlGetVersion devolve a versão real (GetVersionEx mente sem manifesto).
    typedef LONG(WINAPI * RtlGetVersionFn)(OSVERSIONINFOEXW*);
    auto fn = reinterpret_cast<RtlGetVersionFn>(
        reinterpret_cast<void*>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion")));
    if (fn) fn(&vi);
    std::printf("{\"ok\":true,\"tool\":\"tf-audio\",\"version\":\"0.2.1\",\"windows\":{\"major\":%lu,\"minor\":%lu,\"build\":%lu}}\n",
                vi.dwMajorVersion, vi.dwMinorVersion, vi.dwBuildNumber);
    rc = 0;
  } else if (cmd == L"devices") {
    rc = CmdDevices();
  } else if (cmd == L"sessions") {
    rc = CmdSessions();
  } else if (cmd == L"capture") {
    rc = CmdCapture(argc, argv);
  } else if (cmd == L"stream") {
    rc = CmdStream(argc, argv);
  } else {
    Fail("comando desconhecido", E_INVALIDARG);
  }
  std::fflush(stdout);
  CoUninitialize();
  return rc;
}
