#include "Controller.hpp"

#include <algorithm>
#include <chrono>
#include <thread>

#include "Util.hpp"

namespace spacenode {

namespace {
constexpr int kMaxClaimFailures = 6;
constexpr int kShutdownWaitMs = 3000;
}

std::shared_ptr<Controller> Controller::Create (Services services)
{
	return std::shared_ptr<Controller> (new Controller (std::move (services)));
}

Controller::Controller (Services services)
	: s_ (std::move (services)), api_ (s_.config, *s_.http, *s_.store, *s_.shell)
{
}

// ── Plumbing ─────────────────────────────────────────────────────────────────

void Controller::Emit (const std::string& type, Json payload)
{
	{
		std::lock_guard<std::mutex> lock (mutex_);
		if (closed_) return;
	}
	if (s_.sink) s_.sink (type, payload);
}

void Controller::EmitError (const std::string& scope, const std::string& code, const std::string& message)
{
	Json j = Json::MakeObject ();
	j.Set ("scope", scope);
	j.Set ("code", code);
	j.Set ("message", RedactSecrets (message));
	Emit ("error", std::move (j));
}

void Controller::EmitErrorFrom (const std::string& scope, const ApiResult& r)
{
	std::string code = r.code;
	if (code == "invalid_response" || code.empty ()) code = "server";
	Json j = Json::MakeObject ();
	j.Set ("scope", scope);
	j.Set ("code", code);
	j.Set ("message", RedactSecrets (r.message));
	if (r.status >= 100 && r.status <= 599) j.Set ("httpStatus", r.status);
	Emit ("error", std::move (j));
}

void Controller::Spawn (std::function<void ()> work)
{
	{
		std::lock_guard<std::mutex> lock (mutex_);
		if (closed_) return;
		++workers_;
	}
	std::shared_ptr<Controller> self = shared_from_this ();
	std::thread ([self, work] () {
		work ();
		std::lock_guard<std::mutex> lock (self->mutex_);
		--self->workers_;
		self->cv_.notify_all ();
	}).detach ();
}

bool Controller::SleepInterruptible (int milliseconds, unsigned pairEpoch)
{
	std::unique_lock<std::mutex> lock (mutex_);
	cv_.wait_for (lock, std::chrono::milliseconds (milliseconds), [&] { return closed_ || pairEpoch_ != pairEpoch; });
	return !closed_ && pairEpoch_ == pairEpoch;
}

void Controller::Shutdown ()
{
	{
		std::lock_guard<std::mutex> lock (mutex_);
		closed_ = true;
		++pairEpoch_;
		++generateEpoch_;
		cv_.notify_all ();
	}
	s_.http->CancelAll ();
	std::unique_lock<std::mutex> lock (mutex_);
	cv_.wait_for (lock, std::chrono::milliseconds (kShutdownWaitMs), [&] { return workers_ == 0; });
}

void Controller::EmitConnection ()
{
	Json j = Json::MakeObject ();
	bool pairing;
	PairingInfo info;
	long long deadline;
	std::string email;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		pairing = pairing_;
		info = pairingInfo_;
		deadline = pairingDeadline_;
		email = email_;
	}
	if (pairing) {
		j.Set ("status", "pairing");
		Json p = Json::MakeObject ();
		p.Set ("userCode", info.userCode);
		p.Set ("verificationUrl", info.verificationUrl);
		p.Set ("expiresAt", deadline);
		j.Set ("pairing", std::move (p));
	} else if (api_.HasCredentials ()) {
		j.Set ("status", "connected");
		j.Set ("email", email);
	} else {
		j.Set ("status", "disconnected");
	}
	j.Set ("apiBase", s_.config.baseUrl);
	Emit ("connection", std::move (j));
}

// ── Command dispatch ─────────────────────────────────────────────────────────

void Controller::Handle (const std::string& type, const Json& payload)
{
	if (type == "ready") {
		EmitConnection ();
		bool connected;
		{
			std::lock_guard<std::mutex> lock (mutex_);
			connected = !pairing_;
		}
		if (connected && api_.HasCredentials ())
			Spawn ([this] { LoadSessionAndCatalog (); });
	} else if (type == "connect") {
		StartPairing ();
	} else if (type == "openPairing") {
		std::string url;
		{
			std::lock_guard<std::mutex> lock (mutex_);
			if (pairing_) url = pairingInfo_.verificationUrl;
		}
		if (!url.empty ()) s_.shell->OpenUrl (url);
	} else if (type == "cancelConnect") {
		{
			std::lock_guard<std::mutex> lock (mutex_);
			++pairEpoch_;
			pairing_ = false;
			cv_.notify_all ();
		}
		api_.DropPendingPairing ();
		EmitConnection ();
	} else if (type == "disconnect") {
		{
			std::lock_guard<std::mutex> lock (mutex_);
			++pairEpoch_;
			++generateEpoch_;
			generating_ = false;
			pairing_ = false;
			email_.clear ();
			catalog_ = Json ();
			lastBalance_ = Json ();
			lastResult_ = Json ();
			prepared_ = PreparedSource ();
			cv_.notify_all ();
		}
		api_.Disconnect ();
		EmitConnection ();
	} else if (type == "refresh") {
		Spawn ([this] { LoadSessionAndCatalog (); });
	} else if (type == "activate3D") {
		if (s_.capture && !s_.capture->ActivateModel3DWindow ())
			EmitError ("capture", "no_3d_view", "Could not open the 3D window.");
	} else if (type == "testCapture") {
		if (!s_.capture) { EmitError ("capture", "capture_failed", "Capture is unavailable."); return; }
		{
			std::lock_guard<std::mutex> lock (mutex_);
			if (generating_) return;
		}
		const CaptureResult cap = s_.capture->CaptureCurrent3DView ();
		if (!cap.ok) {
			EmitError ("capture", cap.errorCode.empty () ? "capture_failed" : cap.errorCode, cap.errorMessage);
			return;
		}
		Json c = Json::MakeObject ();
		c.Set ("width", cap.view.width);
		c.Set ("height", cap.view.height);
		c.Set ("viewName", cap.view.viewName);
		c.Set ("lowResolution", std::max (cap.view.width, cap.view.height) < kMinRecommendedSidePx);
		c.Set ("diagnostic", true);
		s_.shell->RemoveFile (cap.view.path);
		Emit ("capture", std::move (c));
	} else if (type == "generate") {
		StartGenerate (payload);
	} else if (type == "cancelGenerate") {
		bool was;
		{
			std::lock_guard<std::mutex> lock (mutex_);
			was = generating_;
			++generateEpoch_;
			generating_ = false;
			cv_.notify_all ();   // wakes a lost-connection wait (SleepGenerate)
		}
		if (was) {
			Json j = Json::MakeObject ();
			j.Set ("busy", false);
			Emit ("busy", std::move (j));
			Json st = Json::MakeObject ();
			st.Set ("stage", "cancelled");
			Emit ("status", std::move (st));
		}
	} else if (type == "chooseOption") {
		ChooseOption (static_cast<int> (payload["index"].AsNumber (-1)));
	} else if (type == "save") {
		Spawn ([this] { SaveResult (); });
	} else if (type == "reveal") {
		std::string path;
		{
			std::lock_guard<std::mutex> lock (mutex_);
			path = lastSavedPath_;
		}
		if (!path.empty ()) s_.shell->RevealFile (path);
	} else if (type == "openResult") {
		std::string url;
		{
			std::lock_guard<std::mutex> lock (mutex_);
			url = lastResult_["outputUrl"].AsString ();
		}
		if (IsSafeUrl (url)) s_.shell->OpenUrl (url);
	} else if (type == "openWeb") {
		s_.shell->OpenUrl (s_.config.baseUrl + "/app");
	} else if (type == "restoreRender") {
		const std::string id = payload["id"].AsString ();
		Spawn ([this, id] { RestoreRender (id); });
	}
}

// ── Pairing ──────────────────────────────────────────────────────────────────

void Controller::StartPairing ()
{
	unsigned epoch;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		if (pairing_) return;
		pairing_ = true;                 // optimistic: blocks double clicks
		epoch = ++pairEpoch_;
		pairingInfo_ = PairingInfo ();
	}
	Spawn ([this, epoch] { PairingLoop (epoch); });
}

void Controller::PairingLoop (unsigned epoch)
{
	const auto stale = [&] {
		std::lock_guard<std::mutex> lock (mutex_);
		return closed_ || pairEpoch_ != epoch;
	};

	PairingInfo info;
	const std::string deviceName = s_.shell->MachineName () + " \xC2\xB7 Archicad";
	const ApiResult start = api_.PairStart (deviceName, info);
	if (stale ()) return;
	if (!start.ok) {
		{
			std::lock_guard<std::mutex> lock (mutex_);
			pairing_ = false;
		}
		EmitErrorFrom ("connect", start);
		EmitConnection ();
		return;
	}
	{
		std::lock_guard<std::mutex> lock (mutex_);
		pairingInfo_ = info;
		pairingDeadline_ = s_.shell->NowEpoch () + info.expiresIn;
	}
	EmitConnection ();
	s_.shell->OpenUrl (info.verificationUrl);

	int failures = 0;
	long long deadline;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		deadline = pairingDeadline_ + 15;
	}
	const int pollMs = s_.config.pollIntervalOverrideMs > 0 ? s_.config.pollIntervalOverrideMs : info.pollInterval * 1000;
	int wait = pollMs;
	while (SleepInterruptible (wait, epoch)) {
		if (s_.shell->NowEpoch () > deadline) {
			{
				std::lock_guard<std::mutex> lock (mutex_);
				if (pairEpoch_ != epoch) return;
				pairing_ = false;
			}
			api_.DropPendingPairing ();
			EmitError ("connect", "pair_expired", "The pairing code expired.");
			EmitConnection ();
			return;
		}
		const ClaimResult claim = api_.PairClaim ();
		if (stale ()) return;
		wait = pollMs;
		switch (claim.status) {
			case ClaimStatus::Pending:
				failures = 0;
				break;
			case ClaimStatus::Ready: {
				{
					std::lock_guard<std::mutex> lock (mutex_);
					pairing_ = false;
					email_ = claim.userEmail;
				}
				EmitConnection ();
				LoadSessionAndCatalog ();
				return;
			}
			case ClaimStatus::Expired:
				{
					std::lock_guard<std::mutex> lock (mutex_);
					pairing_ = false;
				}
				EmitError ("connect", "pair_expired", "The pairing code expired.");
				EmitConnection ();
				return;
			case ClaimStatus::Failed:
				if (claim.api.code == "rate_limited") { wait = std::max (wait * 2, 10000); break; }
				if (claim.api.Network () || claim.api.code == "server") {
					if (++failures < kMaxClaimFailures) break;
				}
				{
					std::lock_guard<std::mutex> lock (mutex_);
					pairing_ = false;
				}
				api_.DropPendingPairing ();
				EmitErrorFrom ("connect", claim.api);
				EmitConnection ();
				return;
		}
	}
}

// ── Session / catalog ────────────────────────────────────────────────────────

void Controller::LoadSessionAndCatalog ()
{
	const ApiResult session = api_.Session ();
	if (!session.ok) {
		if (session.code == "unauthorized") EmitConnection ();   // credentials dropped by the client
		EmitErrorFrom ("load", session);
		return;
	}
	{
		std::lock_guard<std::mutex> lock (mutex_);
		email_ = session.data["user"]["email"].AsString (email_);
		lastBalance_ = session.data["balance"];
	}
	Json s = Json::MakeObject ();
	s.Set ("email", session.data["user"]["email"]);
	s.Set ("balance", session.data["balance"]);
	s.Set ("theme", session.data["theme"]);
	Emit ("session", std::move (s));
	EmitConnection ();

	const ApiResult catalog = api_.Catalog ();
	if (!catalog.ok) {
		EmitErrorFrom ("load", catalog);
		return;
	}
	{
		std::lock_guard<std::mutex> lock (mutex_);
		catalog_ = catalog.data;
	}
	Json c = Json::MakeObject ();
	c.Set ("catalog", SlimCatalogForUi (catalog.data));
	Emit ("catalog", std::move (c));
}

// ── Generate (Renderizar 3.0) ────────────────────────────────────────────────

namespace {

constexpr long long kPreparedTtlSeconds = 45 * 60;

double BalanceTotal (const Json& balance)
{
	if (balance.IsNumber ()) return balance.AsNumber ();
	return balance["totalBalance"].AsNumber (balance["total_balance"].AsNumber (-1));
}

// FNV-1a 64: tells "same captured bytes" apart, nothing cryptographic.
std::string Digest (const std::string& bytes)
{
	unsigned long long h = 1469598103934665603ULL;
	for (unsigned char c : bytes) { h ^= c; h *= 1099511628211ULL; }
	static const char* hex = "0123456789abcdef";
	std::string out (16, '0');
	for (int i = 15; i >= 0; --i) { out[static_cast<std::size_t> (i)] = hex[h & 15]; h >>= 4; }
	return out + "-" + std::to_string (bytes.size ());
}

void SetStage (Json& j, const char* stage) { j.Set ("stage", stage); }

} // namespace

bool Controller::SleepGenerate (int milliseconds, unsigned epoch)
{
	std::unique_lock<std::mutex> lock (mutex_);
	cv_.wait_for (lock, std::chrono::milliseconds (milliseconds), [&] { return closed_ || generateEpoch_ != epoch; });
	return !closed_ && generateEpoch_ == epoch;
}

void Controller::StartGenerate (const Json& payload)
{
	const Render3Options options = Render3Options::FromJson (payload);
	Json catalog;
	Json balance;
	bool busy = false;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		if (generating_) { busy = true; }
		catalog = catalog_;
		balance = lastBalance_;
	}
	if (busy) { EmitError ("generate", "busy", "A generation is already running."); return; }
	if (!api_.HasCredentials ()) { EmitError ("generate", "not_connected", "Connect your SpaceNode account first."); return; }
	if (!catalog.IsObject ()) { EmitError ("generate", "catalog_missing", "The catalog has not loaded yet."); return; }
	if (!HasRender3 (catalog)) { EmitError ("generate", "render3_unavailable", "Render 3.0 is not available on this account yet."); return; }
	{
		const OptionsCheck check = ValidateRender3 (catalog, options);
		if (!check.ok) {
			Json j = Json::MakeObject ();
			j.Set ("scope", "generate");
			j.Set ("code", "invalid_options");
			j.Set ("field", check.field);
			j.Set ("message", check.message);
			Emit ("error", std::move (j));
			return;
		}
	}
	{
		const int cost = Render3Cost (catalog, options.engine);
		const double have = BalanceTotal (balance);
		if (cost > 0 && have >= 0 && have < cost) {
			Json j = Json::MakeObject ();
			j.Set ("scope", "generate");
			j.Set ("code", "insufficient_nodes");
			j.Set ("message", "");
			j.Set ("cost", cost);
			j.Set ("balance", have);
			Emit ("error", std::move (j));
			return;
		}
	}
	if (!s_.capture) { EmitError ("generate", "capture_failed", "Capture is unavailable."); return; }

	// Claim the job slot BEFORE the (slow, modal-ish) capture so a double click
	// can't start two paid generations.
	unsigned epoch = 0;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		busy = generating_;
		if (!busy) {
			generating_ = true;
			epoch = ++generateEpoch_;
		}
	}
	if (busy) { EmitError ("generate", "busy", "A generation is already running."); return; }
	{
		Json b = Json::MakeObject ();
		b.Set ("busy", true);
		Emit ("busy", std::move (b));
		Json st = Json::MakeObject ();
		SetStage (st, "capture");
		Emit ("status", std::move (st));
	}

	const CaptureResult cap = s_.capture->CaptureCurrent3DView ();
	if (!cap.ok) {
		{
			std::lock_guard<std::mutex> lock (mutex_);
			if (generateEpoch_ == epoch) generating_ = false;
		}
		Json b = Json::MakeObject ();
		b.Set ("busy", false);
		Emit ("busy", std::move (b));
		EmitError ("capture", cap.errorCode.empty () ? "capture_failed" : cap.errorCode, cap.errorMessage);
		return;
	}
	{
		Json c = Json::MakeObject ();
		c.Set ("width", cap.view.width);
		c.Set ("height", cap.view.height);
		c.Set ("viewName", cap.view.viewName);
		c.Set ("lowResolution", std::max (cap.view.width, cap.view.height) < kMinRecommendedSidePx);
		Emit ("capture", std::move (c));
	}
	CapturedView view = cap.view;
	Spawn ([this, epoch, options, view, catalog] { RunGenerate (epoch, options, view, catalog); });
}

void Controller::RunGenerate (unsigned epoch, Render3Options options, CapturedView view, Json catalog)
{
	const auto stale = [&] {
		std::lock_guard<std::mutex> lock (mutex_);
		return closed_ || generateEpoch_ != epoch;
	};
	const auto finish = [&] {
		{
			std::lock_guard<std::mutex> lock (mutex_);
			if (generateEpoch_ == epoch) generating_ = false;
		}
		Json b = Json::MakeObject ();
		b.Set ("busy", false);
		Emit ("busy", std::move (b));
	};
	const auto stage = [&] (const char* name) {
		Json st = Json::MakeObject ();
		SetStage (st, name);
		Emit ("status", std::move (st));
	};
	// 404 from /api/render3* = the account lost access to the 3.0 (canUseRender3).
	const auto emitRender3Error = [&] (const ApiResult& r) {
		if (r.code == "not_found") {
			EmitError ("generate", "render3_unavailable", "Render 3.0 is not available on this account.");
			return;
		}
		EmitErrorFrom ("generate", r);
	};

	std::string bytes;
	const bool read = s_.shell->ReadFile (view.path, bytes);
	s_.shell->RemoveFile (view.path);
	if (!read || bytes.empty ()) {
		if (!stale ()) { EmitError ("capture", "capture_failed", "The captured image could not be read."); finish (); }
		return;
	}
	if (static_cast<long long> (bytes.size ()) > kMaxSourceBytes) {
		if (!stale ()) { EmitError ("capture", "image_too_large", "The captured image is larger than 15 MB."); finish (); }
		return;
	}

	// 1) the print: reuse the one prepared for these exact bytes, or upload + read
	//    (nothing is charged up to here).
	const std::string digest = Digest (bytes);
	std::string account;
	Render3Reading reading;
	bool reused = false;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		account = s_.config.baseUrl + "|" + email_;
		const long long now = s_.shell->NowEpoch ();
		if (prepared_.reading.ok && prepared_.digest == digest && prepared_.account == account && now - prepared_.at <= kPreparedTtlSeconds) {
			reading = prepared_.reading;
			reused = true;
		}
	}
	if (!reused) {
		stage ("upload");
		std::string key, uploadUrl;
		ApiResult r = api_.SignUpload ("render-source", view.mime, static_cast<long long> (bytes.size ()), key, uploadUrl);
		if (stale ()) return;
		if (!r.ok) { EmitErrorFrom ("generate", r); finish (); return; }
		r = api_.PutBytes (uploadUrl, view.mime, bytes);
		if (stale ()) return;
		if (!r.ok) {
			EmitError ("generate", r.Network () ? "network" : "server", "The image upload failed. Nothing was charged.");
			finish ();
			return;
		}
		stage ("read");
		r = api_.Render3Read (key);
		if (stale ()) return;
		if (!r.ok) { emitRender3Error (r); finish (); return; }
		reading = ParseRender3Read (r.data);
		if (!reading.ok) {
			EmitError ("generate", "read_failed", "Could not prepare the view. Nothing was charged.");
			finish ();
			return;
		}
		std::lock_guard<std::mutex> lock (mutex_);
		prepared_.digest = digest;
		prepared_.account = account;
		prepared_.at = s_.shell->NowEpoch ();
		prepared_.reading = reading;
	}
	bytes.clear ();
	bytes.shrink_to_fit ();
	{
		Json rd = Json::MakeObject ();
		rd.Set ("projectType", reading.projectType);
		rd.Set ("surfaces", reading.surfaces);
		rd.Set ("readingOk", reading.readingOk);
		rd.Set ("reused", reused);
		Emit ("reading", std::move (rd));
	}

	// 2) /api/render3 (this is where Nodes are charged)
	stage ("generate");
	const long long startedAt = s_.shell->NowEpoch ();
	const Json body = BuildRender3Payload (options, reading, view.facts, api_.Config ().clientVersion, Render3SceneTextMax (catalog));
	const ApiResult r = api_.Render3 (body);
	if (stale ()) return;   // cancelled: the server may still finish — it lands in the history

	const int expected = Render3OptionCount (catalog, options.engine);
	Json opts = Json::MakeArray ();
	Json money = Json::MakeObject ();
	bool recovered = false;
	if (r.ok) {
		opts = Render3OptionsFrom (r.data);
		money.Set ("nodesCharged", r.data["nodesCharged"]);
		money.Set ("refunded", r.data["refunded"]);
		money.Set ("failedOptions", r.data["failed"]);
		money.Set ("totalBalance", r.data["totalBalance"]);
		if (opts.Size () == 0) {
			EmitError ("generate", "generate_failed", "The server answered without an image.");
			finish ();
			return;
		}
	} else if (r.Network ()) {
		opts = RecoverLostRender3 (epoch, startedAt, expected, catalog);
		if (stale ()) return;
		if (opts.Size () == 0) {
			EmitError ("generate", "generate_lost", "The connection dropped during generation. Check the history before generating again: Nodes may have been used.");
			finish ();
			return;
		}
		double charged = 0;
		for (const Json& o : opts.Items ()) charged += o["nodesCharged"].AsNumber (0);
		money.Set ("nodesCharged", charged);
		money.Set ("failedOptions", expected - static_cast<int> (opts.Size ()));
		recovered = true;
	} else {
		if (r.status == 400) {
			// "Envie a imagem de novo": the prepared print is no longer accepted.
			std::lock_guard<std::mutex> lock (mutex_);
			prepared_ = PreparedSource ();
		}
		if (r.data["totalBalance"].IsNumber ()) {
			std::lock_guard<std::mutex> lock (mutex_);
			lastBalance_ = Json::MakeObject ();
			lastBalance_.Set ("totalBalance", r.data["totalBalance"]);
		}
		if (r.status == 502 && r.data["refunded"].AsNumber (0) > 0) {
			Json j = Json::MakeObject ();
			j.Set ("scope", "generate");
			j.Set ("code", "render3_refunded");
			j.Set ("message", RedactSecrets (r.message));
			j.Set ("refunded", r.data["refunded"]);
			j.Set ("totalBalance", r.data["totalBalance"]);
			Emit ("error", std::move (j));
		} else {
			emitRender3Error (r);
		}
		finish ();
		return;
	}

	const Json& engine = Render3Engine (catalog, options.engine);
	Json result = Json::MakeObject ();
	result.Set ("render3", true);
	result.Set ("options", opts);
	result.Set ("optionIndex", 0);
	result.Set ("outputUrl", opts[static_cast<std::size_t> (0)]["outputUrl"]);
	result.Set ("renderId", opts[static_cast<std::size_t> (0)]["renderId"]);
	result.Set ("previewUrl", Json ());
	result.Set ("originalUrl", reading.inputUrl);
	for (const Json::Member& m : money.Members ()) result.Set (m.first, m.second);
	result.Set ("recovered", recovered);
	result.Set ("reused", reused);
	result.Set ("engine", options.engine);
	result.Set ("engineName", engine["name"].AsString (options.engine));
	result.Set ("light", options.light);
	result.Set ("fixtures", options.fixtures);
	result.Set ("projectType", reading.projectType);
	result.Set ("resolution", "2k");
	result.Set ("viewName", view.viewName);
	result.Set ("sourceWidth", view.width);
	result.Set ("sourceHeight", view.height);
	result.Set ("createdAt", s_.shell->NowEpoch ());
	result.Set ("signedAt", s_.shell->NowEpoch ());
	{
		std::lock_guard<std::mutex> lock (mutex_);
		if (result["totalBalance"].IsNumber ()) {
			lastBalance_ = Json::MakeObject ();
			lastBalance_.Set ("totalBalance", result["totalBalance"]);
		}
		lastResult_ = result;
		lastSavedPath_.clear ();
	}
	Emit ("result", result);
	finish ();
}

// Connection lost after POST /api/render3: the server keeps generating (and
// charging). Wait for the click to end, then adopt the 3.0 rows created after
// it started — at most as many as the engine makes per click, oldest first.
Json Controller::RecoverLostRender3 (unsigned epoch, long long startedAt, int expected, const Json& catalog)
{
	Json found = Json::MakeArray ();
	{
		Json st = Json::MakeObject ();
		SetStage (st, "recover");
		Emit ("status", std::move (st));
	}
	const long long elapsed = s_.shell->NowEpoch () - startedAt;
	long long wait = s_.config.recoverWaitSeconds - elapsed;
	if (wait < s_.config.recoverMinWaitSeconds) wait = s_.config.recoverMinWaitSeconds;
	if (wait > 0 && !SleepGenerate (static_cast<int> (wait * 1000), epoch)) return found;

	std::vector<std::string> known;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		for (const Json& o : lastResult_["options"].Items ()) known.push_back (o["renderId"].AsString ());
		known.push_back (lastResult_["renderId"].AsString ());
	}
	const std::vector<std::string> engines = Render3DbEngines (catalog);
	const ApiResult list = api_.ListRenders ();
	if (!list.ok) return found;

	std::vector<const Json*> rows;
	for (const Json& row : list.data["renders"].Items ()) {
		const std::string id = row["id"].AsString ();
		if (id.empty () || std::find (known.begin (), known.end (), id) != known.end ()) continue;
		if (std::find (engines.begin (), engines.end (), row["engine"].AsString ()) == engines.end ()) continue;
		if (!IsSafeUrl (row["output_url"].AsString ())) continue;
		long long created = 0;
		if (!ParseIso8601 (row["created_at"].AsString (), created) || created < startedAt - 60) continue;
		rows.push_back (&row);
	}
	// The history comes newest first; the click's first option is the oldest.
	for (auto it = rows.rbegin (); it != rows.rend () && static_cast<int> (found.Size ()) < expected; ++it) {
		Json item = Json::MakeObject ();
		item.Set ("outputUrl", (**it)["output_url"]);
		item.Set ("renderId", (**it)["id"]);
		item.Set ("variant", Json ());
		item.Set ("nodesCharged", (**it)["nodes_charged"]);
		found.Push (std::move (item));
	}
	return found;
}

void Controller::ChooseOption (int index)
{
	Json result;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		const Json& opts = lastResult_["options"];
		if (index < 0 || static_cast<std::size_t> (index) >= opts.Size ()) return;
		const Json& chosen = opts[static_cast<std::size_t> (index)];
		if (!IsSafeUrl (chosen["outputUrl"].AsString ())) return;
		lastResult_.Set ("outputUrl", chosen["outputUrl"]);
		lastResult_.Set ("renderId", chosen["renderId"]);
		lastResult_.Set ("optionIndex", index);
		lastSavedPath_.clear ();
		result = lastResult_;
	}
	Emit ("result", result);
}

// ── Recover / save ───────────────────────────────────────────────────────────

void Controller::RestoreRender (const std::string& renderId)
{
	std::string id = renderId;
	if (id.empty ()) {
		std::lock_guard<std::mutex> lock (mutex_);
		id = lastResult_["renderId"].AsString ();
	}
	const ApiResult r = api_.GetRender (id);
	if (!r.ok) { EmitErrorFrom ("load", r); return; }
	Json result = Json::MakeObject ();
	result.Set ("renderId", r.data["id"]);
	result.Set ("outputUrl", r.data["outputUrl"]);
	result.Set ("previewUrl", r.data["previewUrl"]);
	result.Set ("originalUrl", r.data["inputUrl"]);
	result.Set ("nodesCharged", r.data["nodesCharged"]);
	result.Set ("signedAt", s_.shell->NowEpoch ());
	result.Set ("restored", true);
	if (r.data["outputUrl"].AsString ().empty ()) {
		EmitError ("load", "generate_failed", "This render has no image yet.");
		return;
	}
	{
		std::lock_guard<std::mutex> lock (mutex_);
		// keep context fields from the in-memory result when it is the same render
		if (lastResult_["renderId"].AsString () == r.data["id"].AsString ()) {
			// Only the chosen option comes back: the other one's link expired too,
			// and it stays in the History.
			for (const char* k : {"render3", "engine", "engineName", "light", "fixtures", "projectType", "resolution", "viewName", "totalBalance"})
				if (lastResult_.Has (k)) result.Set (k, lastResult_[k]);
		}
		lastResult_ = result;
	}
	Emit ("result", result);
}

void Controller::SaveResult ()
{
	std::string url, renderId;
	{
		std::lock_guard<std::mutex> lock (mutex_);
		url = lastResult_["outputUrl"].AsString ();
		renderId = lastResult_["renderId"].AsString ();
	}
	if (url.empty ()) { EmitError ("save", "save_failed", "There is no result to save."); return; }

	Json st = Json::MakeObject ();
	st.Set ("stage", "save");
	Emit ("status", std::move (st));

	std::string bytes;
	const ApiResult d = api_.Download (url, bytes);
	if (!d.ok) { EmitError ("save", d.Network () ? "network" : "save_failed", "Could not download the image."); return; }
	std::string ext = SniffImageExtension (bytes);
	if (ext.empty () || bytes.size () < 32) { EmitError ("save", "save_failed", "The downloaded file is not an image."); return; }

	const std::string dir = JoinPath (s_.shell->PicturesDirectory (), "SpaceNode");
	if (!s_.shell->EnsureDirectory (dir)) { EmitError ("save", "save_failed", "Could not create the output folder."); return; }
	const std::string stamp = FormatTimestampForFile (s_.shell->NowEpoch ());
	const std::string tail = SanitizeFileComponent (renderId, 8);
	const std::string name = "spacenode-archicad-" + stamp + (tail.empty () ? "" : "-" + tail) + "." + ext;
	const std::string path = JoinPath (dir, name);
	if (!s_.shell->WriteFile (path, bytes)) { EmitError ("save", "save_failed", "Could not write the file."); return; }
	{
		std::lock_guard<std::mutex> lock (mutex_);
		lastSavedPath_ = path;
	}
	Json j = Json::MakeObject ();
	j.Set ("path", path);
	j.Set ("name", name);
	Emit ("saved", std::move (j));
}

} // namespace spacenode
