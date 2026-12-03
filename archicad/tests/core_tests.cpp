#include <algorithm>
#include <thread>

#include "Fakes.hpp"
#include "TestKit.hpp"
#include "../core/Generation.hpp"
#include "../core/Util.hpp"

using namespace spacenode;
using namespace fakes;

static std::string MakePng (int w, int h)
{
	std::string s ("\x89PNG\r\n\x1a\n", 8);
	s += std::string ("\0\0\0\x0d", 4) + "IHDR";
	for (int v : {w, h}) {
		s.push_back (static_cast<char> ((v >> 24) & 255)); s.push_back (static_cast<char> ((v >> 16) & 255));
		s.push_back (static_cast<char> ((v >> 8) & 255)); s.push_back (static_cast<char> (v & 255));
	}
	s += std::string ("\x08\x06\0\0\0", 5);
	s += std::string (64, 'x');
	return s;
}

static const char* kUuid = "0b2d6f0e-1c3a-4e5b-8f7a-9c0d1e2f3a4b";
static const char* kUuid2 = "2c4e6a8b-0d1f-4a3b-9c5d-7e8f9a0b1c2d";

static const char* kCatalog = R"({
 "version":11,
 "engines":[{"id":"vega","name":"Vega","resolutions":[{"id":"hd","label":"HD","nodes":10}]}],
 "render3":{
  "engines":[{"id":"rigel","name":"Rigel 3.0","nodes":10,"options":1},{"id":"sirius","name":"Sirius 3.0","nodes":30,"options":1}],
  "defaults":{"engine":"rigel","light":"original","fixtures":"preserve"},
  "lights":[{"id":"original","label":"Original"},{"id":"dia","label":"Dia"},{"id":"entardecer","label":"Entardecer"},{"id":"noite","label":"Noite"}],
  "fixtures":[{"id":"preserve","label":"Manter"},{"id":"on","label":"Acesas"},{"id":"off","label":"Apagadas"}],
  "resolution":"2k",
  "historyNames":{"mai27flash":"Rigel 3.0","mai27":"Sirius 3.0"},
  "limits":{"maxSamples":4,"sceneTextMax":40,"sourceMaxBytes":15728640}
 },
 "i18n":{"en":{"presets":{"Sala de estar":"Living room"},"render3":{"lights":{"dia":"Day"},"fixtures":{"on":"On"}}}},
 "animar":{"huge":"ignored"}
})";

// Same account before the 3.0 opens to everyone (canUseRender3 = false).
static const char* kCatalogNo3 = R"({"version":11,"engines":[{"id":"vega","name":"Vega","resolutions":[{"id":"hd","nodes":10}]}]})";

static const char* kReadOk = R"({"inputUrl":"https://cdn.test/render3-source/u/in.png","width":1920,"height":1080,"readingOk":true,
 "reading":{"projectType":"exterior","surfaces":[
  {"nome":"Piso","material":"porcelanato","surface":"floor","where":"bottom"},
  {"nome":"","material":"x","surface":"wall","where":"left"},
  {"nome":"Parede","material":"reboco","surface":"wall","where":"left"}]}})";

// ── Json ─────────────────────────────────────────────────────────────────────

TEST (json_roundtrip_and_escapes)
{
	std::string err;
	const Json j = Json::Parse (R"({"a":[1,2.5,-3e2,true,null,"x\u00e9\n\ud83d\ude00"],"b":{"c":"d"}})", &err);
	CHECK (err.empty ());
	CHECK_EQ (j["a"].Size (), static_cast<std::size_t> (6));
	CHECK_EQ (j["a"][1].AsNumber (), 2.5);
	CHECK_EQ (j["a"][2].AsNumber (), -300.0);
	CHECK_EQ (j["a"][5].AsString (), std::string ("x\xC3\xA9\n\xF0\x9F\x98\x80"));
	CHECK_EQ (j["b"]["c"].AsString (), std::string ("d"));
	CHECK (j["missing"]["deep"].IsNull ());
	const Json again = Json::Parse (j.Dump ());
	CHECK_EQ (again.Dump (), j.Dump ());
}

TEST (json_rejects_bad_input)
{
	for (const char* bad : {"", "{", "[1,]", "{\"a\":}", "\"\\ud800\"", "tru", "{\"a\":1} x", "\"a\nb\""}) {
		std::string err;
		const Json j = Json::Parse (bad, &err);
		CHECK (j.IsNull ());
		CHECK (!err.empty ());
	}
	std::string deep (200, '[');
	std::string err;
	Json::Parse (deep, &err);
	CHECK (!err.empty ());
}

TEST (json_dump_is_js_safe)
{
	const Json j (std::string ("a\xE2\x80\xA8" "b\xE2\x80\xA9" "c"));
	const std::string out = j.Dump ();
	CHECK (out.find ("\\u2028") != std::string::npos);
	CHECK (out.find ("\\u2029") != std::string::npos);
	CHECK (out.find ("\xE2\x80\xA8") == std::string::npos);
}

// ── Util ─────────────────────────────────────────────────────────────────────

TEST (util_base_url)
{
	std::string err;
	CHECK_EQ (NormalizeBaseUrl ("https://spacenode.app/", &err), std::string ("https://spacenode.app"));
	CHECK_EQ (NormalizeBaseUrl ("https://SpaceNode.app:443/x?y#z"), std::string ("https://spacenode.app"));
	CHECK_EQ (NormalizeBaseUrl ("http://localhost:3000"), std::string ("http://localhost:3000"));
	CHECK_EQ (NormalizeBaseUrl ("http://127.0.0.1:8080/"), std::string ("http://127.0.0.1:8080"));
	CHECK (NormalizeBaseUrl ("http://spacenode.app", &err).empty ());
	CHECK (NormalizeBaseUrl ("ftp://x", &err).empty ());
	CHECK (NormalizeBaseUrl ("https://user:pw@evil.com", &err).empty ());
	CHECK (NormalizeBaseUrl ("https://", &err).empty ());
	CHECK (NormalizeBaseUrl ("https://a.b:80x", &err).empty ());
}

TEST (util_safe_urls_and_host)
{
	CHECK (IsSafeUrl ("https://x.supabase.co/a?token=1"));
	CHECK (IsSafeUrl ("http://localhost:3000/a"));
	CHECK (!IsSafeUrl ("http://evil.com/a"));
	CHECK (!IsSafeUrl ("javascript:alert(1)"));
	CHECK (!IsSafeUrl ("file:///etc/passwd"));
	CHECK (SameHost ("https://spacenode.app/integrations/pair", "https://spacenode.app"));
	CHECK (!SameHost ("https://spacenode.app.evil.com/x", "https://spacenode.app"));
	CHECK (!SameHost ("http://localhost:3000/x", "http://localhost:3001"));
}

TEST (util_images_dates_misc)
{
	int w = 0, h = 0;
	CHECK (ImageDimensions (MakePng (1920, 1080), w, h));
	CHECK_EQ (w, 1920);
	CHECK_EQ (h, 1080);
	// JPEG: SOI, APP0 (len 16), SOF0 (1024x768)
	std::string jpg ("\xFF\xD8\xFF\xE0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00", 20);
	jpg += std::string ("\xFF\xC0\x00\x11\x08\x03\x00\x04\x00\x03", 10) + std::string (20, '\0');
	CHECK (ImageDimensions (jpg, w, h));
	CHECK_EQ (w, 1024);
	CHECK_EQ (h, 768);
	CHECK (!ImageDimensions ("not an image at all, long enough........", w, h));
	CHECK_EQ (SniffImageExtension (MakePng (1, 1)), std::string ("png"));
	CHECK_EQ (SniffImageExtension (jpg), std::string ("jpg"));
	CHECK_EQ (SniffImageExtension ("<html>"), std::string (""));

	long long t = 0;
	CHECK (ParseIso8601 ("2026-10-06T12:34:56.789Z", t));
	CHECK_EQ (t, 1791290096LL);
	CHECK (ParseIso8601 ("2026-10-06T09:34:56-03:00", t));
	CHECK_EQ (t, 1791290096LL);
	CHECK (!ParseIso8601 ("yesterday", t));
	CHECK_EQ (FormatTimestampForFile (1791290096LL), std::string ("20261006-123456"));
	CHECK_EQ (SanitizeFileComponent ("a/b c..d"), std::string ("a-b-c-d"));
	CHECK (IsUuid (kUuid));
	CHECK (!IsUuid ("../../etc"));
	CHECK_EQ (UrlEncode ("a b&c"), std::string ("a%20b%26c"));
	const std::string red = RedactSecrets ("Authorization: Bearer abc.def.ghi\n{\"accessToken\":\"sekret\"} u?token=zzz&x=1");
	CHECK (red.find ("abc.def") == std::string::npos);
	CHECK (red.find ("sekret") == std::string::npos);
	CHECK (red.find ("zzz") == std::string::npos);
}

// ── Generation ───────────────────────────────────────────────────────────────

TEST (generation_validate_and_payload)
{
	const Json cat = Json::Parse (kCatalog);
	CHECK (HasRender3 (cat));
	CHECK (!HasRender3 (Json::Parse (kCatalogNo3)));
	CHECK (!HasRender3 (Json::Parse (R"({"render3":{"engines":[]}})")));
	CHECK_EQ (Render3Cost (cat, "rigel"), 10);
	CHECK_EQ (Render3Cost (cat, "sirius"), 30);
	CHECK_EQ (Render3Cost (cat, "vega"), -1);   // classic engines are not 3.0
	CHECK_EQ (Render3OptionCount (cat, "rigel"), 1);
	CHECK_EQ (Render3OptionCount (cat, "nope"), 1);
	CHECK_EQ (Render3SceneTextMax (cat), static_cast<std::size_t> (40));
	CHECK_EQ (Render3SceneTextMax (Json::Parse (R"({"render3":{"engines":[{"id":"a"}]}})")), kDefaultSceneTextMax);
	const std::vector<std::string> db = Render3DbEngines (cat);
	CHECK_EQ (db.size (), static_cast<std::size_t> (2));
	CHECK_EQ (Render3DbEngines (Json::Parse (R"({"render3":{"engines":[{"id":"a"}]}})")).size (), static_cast<std::size_t> (4));

	Render3Options o;
	o.engine = "rigel"; o.light = "noite"; o.fixtures = "on";
	CHECK (ValidateRender3 (cat, o).ok);
	Render3Options bad = o; bad.engine = "vega";
	CHECK_EQ (ValidateRender3 (cat, bad).field, std::string ("engine"));
	bad = o; bad.light = "aurora";
	CHECK_EQ (ValidateRender3 (cat, bad).field, std::string ("light"));
	bad = o; bad.fixtures = "blink";
	CHECK_EQ (ValidateRender3 (cat, bad).field, std::string ("fixtures"));
	CHECK (!ValidateRender3 (Json::Parse (kCatalogNo3), o).ok);
	const Render3Options parsed = Render3Options::FromJson (Json::Parse (R"({"engine":"sirius"})"));
	CHECK_EQ (parsed.light, std::string ("original"));
	CHECK_EQ (parsed.fixtures, std::string ("preserve"));

	// Scene text: one line, trimmed, capped in characters (not bytes).
	CHECK_EQ (CleanSceneText ("  um\n\tdois   tr\x01" "es ", 100), std::string ("um dois tres"));
	CHECK_EQ (CleanSceneText ("\xC3\xA1\xC3\xA9\xC3\xAD", 2), std::string ("\xC3\xA1\xC3\xA9"));

	// Reading: unsafe URL refused; empty names dropped; exterior kept.
	CHECK (!ParseRender3Read (Json::Parse (R"J({"inputUrl":"javascript:alert(1)"})J")).ok);
	CHECK (!ParseRender3Read (Json::Parse ("[]")).ok);
	const Render3Reading reading = ParseRender3Read (Json::Parse (kReadOk));
	CHECK (reading.ok);
	CHECK (reading.readingOk);
	CHECK_EQ (reading.projectType, std::string ("exterior"));
	CHECK_EQ (reading.surfaces.Size (), static_cast<std::size_t> (2));
	CHECK_EQ (reading.width, 1920);
	const Render3Reading noReading = ParseRender3Read (Json::Parse (R"({"inputUrl":"https://cdn.test/a.png","reading":{"projectType":"moon"}})"));
	CHECK (noReading.ok);
	CHECK_EQ (noReading.projectType, std::string ("interior"));
	CHECK_EQ (noReading.surfaces.Size (), static_cast<std::size_t> (0));

	Json facts = Json::MakeObject ();
	facts.Set ("camera", Json::Parse (R"({"fovDeg":50})"));
	o.sceneText = "  um cachorro\nno sofa e muito mais texto do que cabe aqui  ";
	const Json body = BuildRender3Payload (o, reading, facts, "", Render3SceneTextMax (cat));
	CHECK_EQ (body["inputUrl"].AsString (), std::string ("https://cdn.test/render3-source/u/in.png"));
	CHECK_EQ (body["engine"].AsString (), std::string ("rigel"));
	CHECK_EQ (body["light"].AsString (), std::string ("noite"));
	CHECK_EQ (body["fixtures"].AsString (), std::string ("on"));
	CHECK_EQ (body["projectType"].AsString (), std::string ("exterior"));
	CHECK (body["samples"].IsArray ());
	CHECK_EQ (body["sceneText"].AsString ().size (), static_cast<std::size_t> (40));
	CHECK_EQ (body["modelFacts"]["camera"]["fovDeg"].AsNumber (), 50.0);
	CHECK (!body.Has ("sourceKey"));
	CHECK (!body.Has ("resolution"));
	CHECK_EQ (body["client"]["kind"].AsString (), std::string ("archicad"));
	CHECK (!body["client"].Has ("version"));
	CHECK (!BuildRender3Payload (o, reading, Json (), "", 500).Has ("modelFacts"));
	CHECK_EQ (BuildRender3Payload (o, reading, Json (), "1.1.0", 500)["client"]["version"].AsString (), std::string ("1.1.0"));

	const Json opts = Render3OptionsFrom (Json::Parse (std::string (R"({"outputs":[{"url":"https://cdn.test/a.png","renderId":")") + kUuid +
		R"(","variant":"base"},{"url":"http://evil.test/b.png","renderId":"x"},{"url":"https://cdn.test/c.png","renderId":"not-a-uuid","variant":"v2"}]})"));
	CHECK_EQ (opts.Size (), static_cast<std::size_t> (2));
	CHECK_EQ (opts[static_cast<std::size_t> (0)]["renderId"].AsString (), std::string (kUuid));
	CHECK (opts[static_cast<std::size_t> (1)]["renderId"].IsNull ());
	CHECK_EQ (Render3OptionsFrom (Json::Parse ("{}")).Size (), static_cast<std::size_t> (0));

	const Json slim = SlimCatalogForUi (cat);
	CHECK (!slim.Has ("animar"));
	CHECK (!slim.Has ("engines"));
	CHECK_EQ (slim["render3"]["engines"].Size (), static_cast<std::size_t> (2));
	CHECK (!slim["render3"].Has ("historyNames"));
	CHECK_EQ (slim["render3"]["limits"]["sceneTextMax"].AsNumber (), 40.0);
	CHECK_EQ (slim["i18n"]["render3"]["lights"]["dia"].AsString (), std::string ("Day"));
	CHECK (SlimCatalogForUi (Json::Parse (kCatalogNo3))["render3"].IsNull ());
}

// ── Flow (controller + client over a scripted server) ───────────────────────

struct Rig {
	std::shared_ptr<FakeHttp> http = std::make_shared<FakeHttp> ();
	std::shared_ptr<MemoryCredentialStore> store = std::make_shared<MemoryCredentialStore> ();
	std::shared_ptr<FakeShell> shell = std::make_shared<FakeShell> ();
	FakeCapture capture;
	EventLog log;
	std::shared_ptr<Controller> controller;
	std::atomic<int> refreshCalls{0};
	std::atomic<int> claimCalls{0};
	std::atomic<int> generateCalls{0};
	std::atomic<int> readCalls{0};
	std::atomic<int> sessionUnauthorizedOnce{0};

	Rig ()
	{
		capture.shell = shell.get ();
		capture.pngBytes = MakePng (1920, 1080);
		Controller::Services sv;
		sv.http = http; sv.store = store; sv.shell = shell; sv.capture = &capture;
		sv.config.baseUrl = "https://spacenode.test";
		sv.config.pollIntervalOverrideMs = 20;
		sv.config.recoverWaitSeconds = 0;     // no 170 s wait in tests
		sv.config.recoverMinWaitSeconds = 0;
		sv.sink = [this] (const std::string& t, const Json& p) { log.Add (t, p); };
		controller = Controller::Create (sv);

		http->On ("POST /api/integrations/pair/start", [] (const HttpRequest& r) {
			const Json body = Json::Parse (r.body);
			CHECK_EQ (body["platform"].AsString (), std::string ("archicad"));
			return FakeHttp::Json200 (std::string (R"({"deviceId":")") + kUuid + R"(","deviceSecret":"s3cr3t-device","userCode":"ABCD-1234","verificationUrl":"https://spacenode.test/integrations/pair","expiresIn":600,"pollInterval":1})");
		});
		http->On ("POST /api/integrations/pair/claim", [this] (const HttpRequest& r) {
			const Json body = Json::Parse (r.body);
			CHECK_EQ (body["deviceSecret"].AsString (), std::string ("s3cr3t-device"));
			if (++claimCalls < 2) return FakeHttp::Json200 (R"({"status":"pending"})");
			return FakeHttp::Json200 (R"({"status":"ready","accessToken":"tok-1","expiresAt":1790003600,"userEmail":"a@b.com"})");
		});
		http->On ("POST /api/integrations/pair/refresh", [this] (const HttpRequest&) {
			const int n = ++refreshCalls;
			return FakeHttp::Json200 (R"({"accessToken":"tok-)" + std::to_string (1 + n) + R"(","expiresAt":1790007200})");
		});
		http->On ("GET /api/integrations/session", [this] (const HttpRequest&) {
			if (sessionUnauthorizedOnce.fetch_sub (1) > 0) return FakeHttp::Json200 (R"({"error":"x"})", 401);
			return FakeHttp::Json200 (R"({"ok":true,"user":{"id":"u","email":"a@b.com"},"balance":{"totalBalance":100},"theme":"dark"})");
		});
		http->On ("GET /api/integrations/catalog", [] (const HttpRequest&) { return FakeHttp::Json200 (kCatalog); });
		http->On ("POST /api/uploads/sign", [] (const HttpRequest& r) {
			const Json b = Json::Parse (r.body);
			CHECK_EQ (b["area"].AsString (), std::string ("render-source"));
			CHECK_EQ (b["contentType"].AsString (), std::string ("image/png"));
			CHECK (b["sizeBytes"].AsNumber () > 0);
			return FakeHttp::Json200 (R"({"bucket":"space-mestres","key":"render/source/u/k.png","token":"t","uploadUrl":"https://storage.test/upload?token=zz"})");
		});
		http->On ("PUT /upload", [] (const HttpRequest& r) {
			CHECK_EQ (r.body.substr (1, 3), std::string ("PNG"));
			return FakeHttp::Json200 ("{}");
		});
		http->On ("POST /api/render3/read", [this] (const HttpRequest& r) {
			++readCalls;
			const Json b = Json::Parse (r.body);
			CHECK_EQ (b["sourceKey"].AsString (), std::string ("render/source/u/k.png"));
			return FakeHttp::Json200 (kReadOk);
		});
		http->On ("POST /api/render3", [this] (const HttpRequest& r) {
			++generateCalls;
			const Json b = Json::Parse (r.body);
			CHECK_EQ (b["inputUrl"].AsString (), std::string ("https://cdn.test/render3-source/u/in.png"));
			CHECK_EQ (b["engine"].AsString (), std::string ("rigel"));
			CHECK_EQ (b["projectType"].AsString (), std::string ("exterior"));   // from the reading, not the panel
			CHECK_EQ (b["client"]["kind"].AsString (), std::string ("archicad"));
			CHECK_EQ (b["modelFacts"]["camera"]["fovDeg"].AsNumber (), 50.0);
			// Rigel since 03/12: one image, 10 Nodes.
			return FakeHttp::Json200 (std::string (R"({"outputs":[{"url":"https://cdn.test/out.png","renderId":")") + kUuid +
				R"(","variant":"v2"}],"failed":0,"nodesCharged":10,"refunded":0,"totalBalance":90})");
		});
		http->On ("GET /out.png", [] (const HttpRequest&) { return FakeHttp::Json200 (MakePng (2048, 1152)); });
		http->On ("GET /out2.png", [] (const HttpRequest&) { return FakeHttp::Json200 (MakePng (1536, 1024)); });
	}

	~Rig () { controller->Shutdown (); }

	Json Options () const
	{
		return Json::Parse (R"({"engine":"rigel","light":"dia","fixtures":"on","sceneText":"um cachorro no jardim"})");
	}

	void ConnectAndLoad ()
	{
		controller->Handle ("ready", Json ());
		controller->Handle ("connect", Json ());
		log.WaitMatch ("connection", [] (const Json& p) { return p["status"].AsString () == "connected"; });
		log.WaitFor ("catalog");
	}
};

static bool IsStatus (const Json& p, const char* s) { return p["status"].AsString () == s; }
static bool ScopeIs (const Json& p, const char* s) { return p["scope"].AsString () == s; }

TEST (flow_pairing_happy_path_keeps_secrets_out_of_events)
{
	Rig rig;
	rig.controller->Handle ("ready", Json ());
	CHECK_EQ (rig.log.WaitFor ("connection")["status"].AsString (), std::string ("disconnected"));
	rig.controller->Handle ("connect", Json ());
	const Json pairing = rig.log.WaitMatch ("connection", [] (const Json& p) { return IsStatus (p, "pairing") && p["pairing"].Has ("userCode") && !p["pairing"]["userCode"].AsString ().empty (); });
	CHECK_EQ (pairing["pairing"]["userCode"].AsString (), std::string ("ABCD-1234"));
	const Json connected = rig.log.WaitMatch ("connection", [] (const Json& p) { return IsStatus (p, "connected"); });
	CHECK_EQ (connected["email"].AsString (), std::string ("a@b.com"));
	CHECK (!rig.log.WaitFor ("catalog").IsNull ());
	CHECK_EQ (rig.log.WaitFor ("session")["balance"]["totalBalance"].AsNumber (), 100.0);

	const auto opened = rig.shell->Opened ();
	CHECK (!opened.empty () && opened[0] == "https://spacenode.test/integrations/pair");
	DeviceCredentials c;
	CHECK (rig.store->Load (c));
	CHECK_EQ (c.deviceSecret, std::string ("s3cr3t-device"));
	const std::string all = rig.log.DumpAll ();
	CHECK (all.find ("s3cr3t-device") == std::string::npos);
	CHECK (all.find ("tok-1") == std::string::npos);
	CHECK (all.find ("animar") == std::string::npos);

	for (const HttpRequest& r : rig.http->Requests ()) {
		const bool authed = r.url.find ("/session") != std::string::npos || r.url.find ("/catalog") != std::string::npos;
		bool hasBearer = false;
		for (auto& h : r.headers) if (h.first == "Authorization") hasBearer = h.second == "Bearer tok-1";
		if (authed) CHECK (hasBearer);
		if (r.url.find ("/pair/") != std::string::npos) CHECK (!hasBearer);
	}
}

TEST (flow_rejects_foreign_verification_url)
{
	Rig rig;
	rig.http->On ("POST /api/integrations/pair/start", [] (const HttpRequest&) {
		return FakeHttp::Json200 (std::string (R"({"deviceId":")") + kUuid + R"(","deviceSecret":"s","userCode":"X","verificationUrl":"https://evil.example/pair","expiresIn":600,"pollInterval":1})");
	});
	rig.controller->Handle ("connect", Json ());
	const Json err = rig.log.WaitFor ("error");
	CHECK_EQ (err["scope"].AsString (), std::string ("connect"));
	CHECK (rig.shell->Opened ().empty ());
	CHECK_EQ (rig.http->Count ("POST /api/integrations/pair/claim"), 0);
}

TEST (flow_pairing_http_failure_reports_status_without_secret)
{
	Rig rig;
	rig.http->On ("POST /api/integrations/pair/start", [] (const HttpRequest&) {
		return FakeHttp::Json200 (R"({"error":"server-secret"})", 404);
	});
	rig.controller->Handle ("connect", Json ());
	const Json err = rig.log.WaitFor ("error");
	CHECK_EQ (err["scope"].AsString (), std::string ("connect"));
	CHECK_EQ (err["code"].AsString (), std::string ("not_found"));
	CHECK_EQ (err["httpStatus"].AsNumber (), 404.0);
	CHECK (rig.shell->Opened ().empty ());
	CHECK_EQ (rig.http->Count ("POST /api/integrations/pair/claim"), 0);
}

TEST (flow_capture_diagnostic_works_without_pairing_or_upload)
{
	Rig rig;
	rig.controller->Handle ("testCapture", Json ());
	const Json cap = rig.log.WaitFor ("capture");
	CHECK (cap["diagnostic"].AsBool ());
	CHECK_EQ (cap["width"].AsNumber (), 1920.0);
	CHECK_EQ (rig.capture.captures.load (), 1);
	CHECK (rig.shell->files.count ("/tmp/capture.png") == 0);
	CHECK (rig.http->Requests ().empty ());
	rig.capture.fail = true;
	rig.controller->Handle ("testCapture", Json ());
	CHECK_EQ (rig.log.WaitFor ("error")["code"].AsString (), std::string ("no_3d_view"));
}

TEST (flow_cancel_pairing_stops_polling)
{
	Rig rig;
	rig.http->On ("POST /api/integrations/pair/claim", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"status":"pending"})"); });
	rig.controller->Handle ("connect", Json ());
	rig.log.WaitMatch ("connection", [] (const Json& p) { return IsStatus (p, "pairing") && p["pairing"].Has ("userCode") && !p["pairing"]["userCode"].AsString ().empty (); });
	rig.controller->Handle ("cancelConnect", Json ());
	CHECK (!rig.log.WaitMatch ("connection", [] (const Json& p) { return IsStatus (p, "disconnected"); }).IsNull ());
	std::this_thread::sleep_for (std::chrono::milliseconds (150));
	const int before = rig.http->Count ("POST /api/integrations/pair/claim");
	std::this_thread::sleep_for (std::chrono::milliseconds (400));
	CHECK_EQ (rig.http->Count ("POST /api/integrations/pair/claim"), before);
}

TEST (flow_expired_code_reports_and_resets)
{
	Rig rig;
	rig.http->On ("POST /api/integrations/pair/claim", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"status":"expired"})", 410); });
	rig.controller->Handle ("connect", Json ());
	CHECK_EQ (rig.log.WaitFor ("error")["code"].AsString (), std::string ("pair_expired"));
	CHECK (!rig.log.WaitMatch ("connection", [] (const Json& p) { return IsStatus (p, "disconnected"); }, 3000).IsNull ());
}

TEST (flow_401_refreshes_once_and_retries)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.sessionUnauthorizedOnce = 1;
	rig.controller->Handle ("refresh", Json ());
	rig.log.WaitFor ("session", 2);
	CHECK_EQ (rig.refreshCalls.load (), 1);
	bool sawNew = false;
	for (const HttpRequest& r : rig.http->Requests ())
		for (auto& h : r.headers) if (h.first == "Authorization" && h.second == "Bearer tok-2") sawNew = true;
	CHECK (sawNew);
}

TEST (flow_expired_token_refreshes_before_calling)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.shell->now = 1790003600;      // == expiresAt: inside the skew window
	rig.controller->Handle ("refresh", Json ());
	rig.log.WaitFor ("session", 2);
	CHECK_EQ (rig.refreshCalls.load (), 1);
}

TEST (flow_revoked_device_drops_credentials)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("POST /api/integrations/pair/refresh", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"error":"Dispositivo desconectado."})", 401); });
	rig.shell->now = 1790009999;
	const int disconnectedBefore = rig.log.Count ("connection");
	rig.controller->Handle ("refresh", Json ());
	CHECK_EQ (rig.log.WaitFor ("error")["code"].AsString (), std::string ("unauthorized"));
	rig.log.WaitFor ("connection", disconnectedBefore + 1);
	DeviceCredentials c;
	CHECK (!rig.store->Load (c));
	CHECK_EQ (rig.log.WaitFor ("connection", disconnectedBefore + 1)["status"].AsString (), std::string ("disconnected"));
}

static std::vector<std::string> CallOrder (Rig& rig)
{
	std::vector<std::string> order;
	for (const HttpRequest& r : rig.http->Requests ()) {
		std::string path = r.url;
		const std::size_t p = path.find ("://");
		if (p != std::string::npos) { const std::size_t s = path.find ('/', p + 3); path = s == std::string::npos ? "/" : path.substr (s); }
		const std::size_t q = path.find ('?');
		if (q != std::string::npos) path = path.substr (0, q);
		if (path == "/api/uploads/sign" || path == "/upload" || path == "/api/render3/read" || path == "/api/render3")
			order.push_back (r.method + " " + path);
	}
	return order;
}

TEST (flow_render3_success_choose_option_and_save)
{
	Rig rig;
	rig.ConnectAndLoad ();
	const Json catalogEvent = rig.log.WaitFor ("catalog");
	CHECK_EQ (catalogEvent["catalog"]["render3"]["engines"].Size (), static_cast<std::size_t> (2));
	rig.controller->Handle ("generate", rig.Options ());
	const Json cap = rig.log.WaitFor ("capture");
	CHECK_EQ (cap["width"].AsNumber (), 1920.0);
	CHECK (!cap["lowResolution"].AsBool ());
	const Json reading = rig.log.WaitFor ("reading");
	CHECK_EQ (reading["projectType"].AsString (), std::string ("exterior"));
	CHECK_EQ (reading["surfaces"].Size (), static_cast<std::size_t> (2));
	CHECK (!reading["reused"].AsBool (true));
	const Json result = rig.log.WaitFor ("result");
	CHECK (result["render3"].AsBool ());
	CHECK_EQ (result["options"].Size (), static_cast<std::size_t> (1));
	CHECK_EQ (result["optionIndex"].AsNumber (-1), 0.0);
	CHECK_EQ (result["outputUrl"].AsString (), std::string ("https://cdn.test/out.png"));
	CHECK_EQ (result["originalUrl"].AsString (), std::string ("https://cdn.test/render3-source/u/in.png"));
	CHECK_EQ (result["engineName"].AsString (), std::string ("Rigel 3.0"));
	CHECK_EQ (result["light"].AsString (), std::string ("dia"));
	CHECK_EQ (result["nodesCharged"].AsNumber (), 10.0);
	CHECK_EQ (result["totalBalance"].AsNumber (), 90.0);
	CHECK_EQ (rig.generateCalls.load (), 1);
	rig.log.WaitMatch ("busy", [] (const Json& p) { return !p["busy"].AsBool (true); });
	{
		std::lock_guard<std::mutex> l (rig.shell->m_);
		CHECK (rig.shell->files.count ("/tmp/capture.png") == 0);   // temp capture removed
	}

	// order: sign -> put -> read -> render3 (charged last)
	const std::vector<std::string> order = CallOrder (rig);
	CHECK_EQ (order.size (), static_cast<std::size_t> (4));
	if (order.size () == 4) {
		CHECK_EQ (order[0], std::string ("POST /api/uploads/sign"));
		CHECK_EQ (order[1], std::string ("PUT /upload"));
		CHECK_EQ (order[2], std::string ("POST /api/render3/read"));
		CHECK_EQ (order[3], std::string ("POST /api/render3"));
	}

	// One image: there is no 2nd option to choose.
	Json outOfRange = Json::MakeObject ();
	outOfRange.Set ("index", 1);
	rig.controller->Handle ("chooseOption", outOfRange);
	CHECK_EQ (rig.log.Count ("result"), 1);

	rig.controller->Handle ("save", Json ());
	const Json saved = rig.log.WaitFor ("saved");
	const std::string path = saved["path"].AsString ();
	std::string slashed = path;   // JoinPath uses '\' on Windows
	std::replace (slashed.begin (), slashed.end (), '\\', '/');
	CHECK (slashed.rfind ("/pictures/SpaceNode/spacenode-archicad-20260921", 0) == 0);
	CHECK (path.size () > 4 && path.substr (path.size () - 4) == ".png");
	{
		std::lock_guard<std::mutex> l (rig.shell->m_);
		CHECK (rig.shell->files.count (path) == 1);
		if (rig.shell->files.count (path) == 1) CHECK_EQ (rig.shell->files[path], MakePng (2048, 1152));
	}
	rig.controller->Handle ("reveal", Json ());
	CHECK_EQ (rig.shell->revealed.size (), static_cast<std::size_t> (1));
	rig.controller->Handle ("openResult", Json ());
	CHECK_EQ (rig.shell->Opened ().back (), std::string ("https://cdn.test/out.png"));
}

// No engine returns two options since 03/12 (Rigel went to one image), but the
// add-on stays generic: as many options as the route returns, and the chosen
// one is what Save / Open follow.
TEST (flow_render3_choose_option_when_the_route_returns_two)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("POST /api/render3", [] (const HttpRequest&) {
		return FakeHttp::Json200 (std::string (R"({"outputs":[{"url":"https://cdn.test/out.png","renderId":")") + kUuid +
			R"(","variant":"base"},{"url":"https://cdn.test/out2.png","renderId":")" + kUuid2 + R"(","variant":"v2"}],"failed":0,"nodesCharged":20,"refunded":0,"totalBalance":80})");
	});
	rig.controller->Handle ("generate", rig.Options ());
	const Json result = rig.log.WaitFor ("result");
	CHECK_EQ (result["options"].Size (), static_cast<std::size_t> (2));
	CHECK_EQ (result["nodesCharged"].AsNumber (), 20.0);
	rig.log.WaitMatch ("busy", [] (const Json& p) { return !p["busy"].AsBool (true); });

	Json pick = Json::MakeObject ();
	pick.Set ("index", 1);
	rig.controller->Handle ("chooseOption", pick);
	const Json chosen = rig.log.WaitFor ("result", 2);
	CHECK_EQ (chosen["outputUrl"].AsString (), std::string ("https://cdn.test/out2.png"));
	CHECK_EQ (chosen["renderId"].AsString (), std::string (kUuid2));
	CHECK_EQ (chosen["optionIndex"].AsNumber (), 1.0);
	Json outOfRange = Json::MakeObject ();
	outOfRange.Set ("index", 7);
	rig.controller->Handle ("chooseOption", outOfRange);
	CHECK_EQ (rig.log.Count ("result"), 2);

	rig.controller->Handle ("save", Json ());
	const Json saved = rig.log.WaitFor ("saved");
	{
		std::lock_guard<std::mutex> l (rig.shell->m_);
		const std::string path = saved["path"].AsString ();
		CHECK (rig.shell->files.count (path) == 1);
		if (rig.shell->files.count (path) == 1) CHECK_EQ (rig.shell->files[path], MakePng (1536, 1024));   // the chosen option
	}
	rig.controller->Handle ("openResult", Json ());
	CHECK_EQ (rig.shell->Opened ().back (), std::string ("https://cdn.test/out2.png"));
}

TEST (flow_render3_same_view_reuses_the_read_print)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.controller->Handle ("generate", rig.Options ());
	rig.log.WaitFor ("result");
	rig.log.WaitMatch ("busy", [] (const Json& p) { return !p["busy"].AsBool (true); });
	rig.controller->Handle ("generate", rig.Options ());   // same bytes captured again
	CHECK (rig.log.WaitFor ("reading", 2)["reused"].AsBool ());
	CHECK (!rig.log.WaitFor ("result", 2).IsNull ());
	CHECK_EQ (rig.http->Count ("POST /api/uploads/sign"), 1);
	CHECK_EQ (rig.readCalls.load (), 1);
	CHECK_EQ (rig.generateCalls.load (), 2);

	// A different view (other bytes) uploads and reads again.
	rig.log.WaitMatch ("busy", [] (const Json& p) { return !p["busy"].AsBool (true); });
	rig.capture.pngBytes = MakePng (1920, 1081);
	rig.controller->Handle ("generate", rig.Options ());
	CHECK (!rig.log.WaitFor ("result", 3).IsNull ());
	CHECK_EQ (rig.readCalls.load (), 2);

	// A 400 from /api/render3 ("Envie a imagem de novo") drops the prepared print.
	rig.log.WaitMatch ("busy", [] (const Json& p) { return !p["busy"].AsBool (true); });
	rig.http->On ("POST /api/render3", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"error":"Envie a imagem de novo."})", 400); });
	rig.controller->Handle ("generate", rig.Options ());
	CHECK_EQ (rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); })["message"].AsString (), std::string ("Envie a imagem de novo."));
	rig.log.WaitMatch ("busy", [] (const Json& p) { return !p["busy"].AsBool (true); });
	rig.controller->Handle ("generate", rig.Options ());
	rig.log.WaitFor ("reading", 5);
	CHECK_EQ (rig.readCalls.load (), 3);
}

TEST (flow_generate_blocked_cases)
{
	Rig rig;
	rig.controller->Handle ("generate", rig.Options ());
	CHECK_EQ (rig.log.WaitFor ("error")["code"].AsString (), std::string ("not_connected"));

	rig.ConnectAndLoad ();
	Json bad = rig.Options ();
	bad.Set ("light", "aurora");
	rig.controller->Handle ("generate", bad);
	const Json e = rig.log.WaitMatch ("error", [] (const Json& p) { return p["code"].AsString () == "invalid_options"; });
	CHECK_EQ (e["field"].AsString (), std::string ("light"));

	Json expensive = rig.Options ();
	expensive.Set ("engine", "sirius");
	rig.http->On ("GET /api/integrations/session", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"user":{"email":"a@b.com"},"balance":{"totalBalance":25}})"); });
	rig.controller->Handle ("refresh", Json ());
	rig.log.WaitFor ("session", 2);
	rig.controller->Handle ("generate", expensive);
	const Json shortE = rig.log.WaitMatch ("error", [] (const Json& p) { return p["code"].AsString () == "insufficient_nodes"; });
	CHECK_EQ (shortE["cost"].AsNumber (), 30.0);
	CHECK_EQ (rig.capture.captures.load (), 0);   // never captured, never uploaded, never charged
	CHECK_EQ (rig.generateCalls.load (), 0);
}

TEST (flow_account_without_render3_is_told_before_capturing)
{
	Rig rig;
	rig.http->On ("GET /api/integrations/catalog", [] (const HttpRequest&) { return FakeHttp::Json200 (kCatalogNo3); });
	rig.ConnectAndLoad ();
	CHECK (rig.log.WaitFor ("catalog")["catalog"]["render3"].IsNull ());
	rig.controller->Handle ("generate", rig.Options ());
	CHECK_EQ (rig.log.WaitFor ("error")["code"].AsString (), std::string ("render3_unavailable"));
	CHECK_EQ (rig.capture.captures.load (), 0);

	// Access removed between catalog and click: the read answers 404.
	Rig rig2;
	rig2.http->On ("POST /api/render3/read", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"error":"Não encontrado"})", 404); });
	rig2.ConnectAndLoad ();
	rig2.controller->Handle ("generate", rig2.Options ());
	CHECK_EQ (rig2.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); })["code"].AsString (), std::string ("render3_unavailable"));
	CHECK_EQ (rig2.generateCalls.load (), 0);
}

TEST (flow_unreadable_print_is_not_charged)
{
	Rig rig;
	rig.http->On ("POST /api/render3/read", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"inputUrl":"ftp://x/y.png"})"); });
	rig.ConnectAndLoad ();
	rig.controller->Handle ("generate", rig.Options ());
	CHECK_EQ (rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); })["code"].AsString (), std::string ("read_failed"));
	CHECK_EQ (rig.generateCalls.load (), 0);
}

TEST (flow_capture_failure_surfaces_and_releases_slot)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.capture.fail = true;
	rig.controller->Handle ("generate", rig.Options ());
	CHECK_EQ (rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "capture"); })["code"].AsString (), std::string ("no_3d_view"));
	CHECK_EQ (rig.http->Count ("POST /api/uploads/sign"), 0);
	rig.capture.fail = false;
	rig.controller->Handle ("generate", rig.Options ());
	CHECK (!rig.log.WaitFor ("result").IsNull ());
}

TEST (flow_low_resolution_flagged)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.capture.width = 640; rig.capture.height = 480;
	rig.controller->Handle ("generate", rig.Options ());
	CHECK (rig.log.WaitFor ("capture")["lowResolution"].AsBool ());
}

TEST (flow_server_error_402_maps_to_insufficient_nodes)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("POST /api/render3", [] (const HttpRequest&) { return FakeHttp::Json200 (R"({"error":"Nodes insuficientes. Necessários: 20."})", 402); });
	rig.controller->Handle ("generate", rig.Options ());
	const Json e = rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); });
	CHECK_EQ (e["code"].AsString (), std::string ("insufficient_nodes"));
	CHECK (e["message"].AsString ().rfind ("Nodes insuficientes", 0) == 0);
}

TEST (flow_all_options_failed_is_refunded)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("POST /api/render3", [] (const HttpRequest&) {
		return FakeHttp::Json200 (R"({"error":"Não conseguimos gerar agora. Seus nodes foram devolvidos. Tente de novo.","refunded":10,"totalBalance":100})", 502);
	});
	rig.controller->Handle ("generate", rig.Options ());
	const Json e = rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); });
	CHECK_EQ (e["code"].AsString (), std::string ("render3_refunded"));
	CHECK_EQ (e["refunded"].AsNumber (), 10.0);
	CHECK_EQ (rig.log.Count ("result"), 0);
}

TEST (flow_upload_failure_is_not_charged)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("PUT /upload", [] (const HttpRequest&) { return FakeHttp::Json200 ("{}", 500); });
	rig.controller->Handle ("generate", rig.Options ());
	CHECK (!rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); }).IsNull ());
	CHECK_EQ (rig.readCalls.load (), 0);
	CHECK_EQ (rig.generateCalls.load (), 0);
}

TEST (flow_network_loss_recovers_the_paid_image)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("POST /api/render3", [] (const HttpRequest&) { return FakeHttp::Down (); });
	rig.http->On ("GET /api/renders/list", [] (const HttpRequest&) {
		// newest first, like /api/renders/list
		return FakeHttp::Json200 (std::string (R"({"renders":[
		 {"id":"33333333-3333-4333-8333-333333333333","engine":"vega","created_at":"2026-09-21T14:13:40Z","output_url":"https://cdn.test/classic.png","nodes_charged":30},
		 {"id":")") + kUuid2 + R"(","engine":"mai27flash","created_at":"2026-09-21T14:13:30Z","output_url":"https://cdn.test/v2.png","nodes_charged":10},
		 {"id":")" + kUuid + R"(","engine":"mai27flash","created_at":"2026-09-21T14:13:25Z","output_url":"https://cdn.test/base.png","nodes_charged":10},
		 {"id":"11111111-1111-4111-8111-111111111111","engine":"mai27flash","created_at":"2020-01-01T00:00:00Z","output_url":"https://cdn.test/old.png","nodes_charged":10}]})");
	});
	rig.controller->Handle ("generate", rig.Options ());
	const Json result = rig.log.WaitFor ("result");
	CHECK (result["recovered"].AsBool ());
	CHECK_EQ (result["options"].Size (), static_cast<std::size_t> (1));   // Rigel makes one image: no more than that is adopted
	CHECK_EQ (result["outputUrl"].AsString (), std::string ("https://cdn.test/base.png"));   // oldest row of this click
	CHECK_EQ (result["nodesCharged"].AsNumber (), 10.0);
}

TEST (flow_network_loss_without_match_reports_lost)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("POST /api/render3", [] (const HttpRequest&) { return FakeHttp::Down (); });
	rig.http->On ("GET /api/renders/list", [] (const HttpRequest&) {
		return FakeHttp::Json200 (R"({"renders":[{"id":"11111111-1111-4111-8111-111111111111","engine":"mai27flash","created_at":"2020-01-01T00:00:00Z","output_url":"https://cdn.test/old.png"}]})");
	});
	rig.controller->Handle ("generate", rig.Options ());
	CHECK_EQ (rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); })["code"].AsString (), std::string ("generate_lost"));
}

TEST (flow_restore_render_by_id_and_bad_id)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.http->On ("GET /api/integrations/render", [] (const HttpRequest& r) {
		CHECK (r.url.find (std::string ("id=") + kUuid) != std::string::npos);
		return FakeHttp::Json200 (std::string (R"({"id":")") + kUuid + R"(","status":"completed","inputUrl":"https://cdn.test/in2.png","outputUrl":"https://cdn.test/out2.png","previewUrl":null,"nodesCharged":10})");
	});
	Json p = Json::MakeObject ();
	p.Set ("id", std::string (kUuid));
	rig.controller->Handle ("restoreRender", p);
	const Json restored = rig.log.WaitFor ("result");
	CHECK_EQ (restored["outputUrl"].AsString (), std::string ("https://cdn.test/out2.png"));
	CHECK (!restored.Has ("options"));
	Json bad = Json::MakeObject ();
	bad.Set ("id", "../../x");
	rig.controller->Handle ("restoreRender", bad);
	CHECK (!rig.log.WaitMatch ("error", [] (const Json& e) { return ScopeIs (e, "load"); }).IsNull ());
	CHECK_EQ (rig.http->Count ("GET /api/integrations/render"), 1);
}

TEST (flow_save_refuses_non_image_download)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.controller->Handle ("generate", rig.Options ());
	rig.log.WaitFor ("result");
	rig.http->On ("GET /out.png", [] (const HttpRequest&) { return FakeHttp::Json200 ("<html>sign in</html>......................................."); });
	rig.controller->Handle ("save", Json ());
	CHECK_EQ (rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "save"); })["code"].AsString (), std::string ("save_failed"));
}

TEST (flow_disconnect_clears_everything)
{
	Rig rig;
	rig.ConnectAndLoad ();
	rig.controller->Handle ("disconnect", Json ());
	CHECK (!rig.log.WaitMatch ("connection", [] (const Json& p) { return IsStatus (p, "disconnected"); }, 3000).IsNull ());
	DeviceCredentials c;
	CHECK (!rig.store->Load (c));
	rig.controller->Handle ("generate", rig.Options ());
	CHECK_EQ (rig.log.WaitMatch ("error", [] (const Json& p) { return ScopeIs (p, "generate"); })["code"].AsString (), std::string ("not_connected"));
}

TEST (flow_shutdown_aborts_and_silences)
{
	auto rig = std::make_unique<Rig> ();
	rig->ConnectAndLoad ();
	Rig* r = rig.get ();
	rig->http->On ("POST /api/render3", [r] (const HttpRequest&) {
		for (int i = 0; i < 50 && !r->http->cancelled; ++i) std::this_thread::sleep_for (std::chrono::milliseconds (50));
		return FakeHttp::Down ();
	});
	rig->controller->Handle ("generate", rig->Options ());
	rig->log.WaitFor ("capture");
	std::this_thread::sleep_for (std::chrono::milliseconds (400));
	const int before = rig->log.Count ("error") + rig->log.Count ("result");
	rig->controller->Shutdown ();
	CHECK (rig->http->cancelled);
	CHECK_EQ (rig->log.Count ("error") + rig->log.Count ("result"), before);
}

int main (int argc, char** argv)
{
	return tk::RunAll (argc > 1 ? argv[1] : nullptr);
}
