#include "Generation.hpp"

#include "Util.hpp"

namespace spacenode {

namespace {

const Json& NullJson ()
{
	static const Json null;
	return null;
}

const char* const kLights[] = {"original", "dia", "entardecer", "noite"};
const char* const kFixtures[] = {"preserve", "on", "off"};
// renders.engine of the 3.0 engines when the catalog has no historyNames.
const char* const kDbEnginesFallback[] = {"mai27flash", "mai27", "seedream55", "nb21"};

bool IsUtf8Continuation (unsigned char c) { return (c & 0xC0) == 0x80; }

// Keeps at most maxChars code points (never splits a UTF-8 sequence).
std::string TruncateChars (const std::string& s, std::size_t maxChars)
{
	std::size_t chars = 0;
	for (std::size_t i = 0; i < s.size (); ++i) {
		if (IsUtf8Continuation (static_cast<unsigned char> (s[i]))) continue;
		if (chars == maxChars) return s.substr (0, i);
		++chars;
	}
	return s;
}

bool IdInList (const Json& list, const std::string& id)
{
	for (const Json& item : list.Items ())
		if (item["id"].AsString () == id) return true;
	return false;
}

template <std::size_t N>
bool IdInFixed (const char* const (&ids)[N], const std::string& id)
{
	for (const char* candidate : ids)
		if (id == candidate) return true;
	return false;
}

std::string Field (const Json& obj, const char* key, std::size_t maxChars)
{
	return TruncateChars (CleanSceneText (obj[key].AsString (), 10000), maxChars);
}

} // namespace

Render3Options Render3Options::FromJson (const Json& j)
{
	Render3Options o;
	o.engine = j["engine"].AsString ();
	o.light = j["light"].AsString ("original");
	o.fixtures = j["fixtures"].AsString ("preserve");
	o.sceneText = j["sceneText"].AsString ();
	return o;
}

const Json& Render3Block (const Json& catalog)
{
	const Json& block = catalog["render3"];
	if (!block.IsObject () || !block["engines"].IsArray () || block["engines"].Size () == 0) return NullJson ();
	return block;
}

bool HasRender3 (const Json& catalog) { return !Render3Block (catalog).IsNull (); }

const Json& Render3Engine (const Json& catalog, const std::string& id)
{
	for (const Json& e : Render3Block (catalog)["engines"].Items ())
		if (!id.empty () && e["id"].AsString () == id) return e;
	return NullJson ();
}

int Render3Cost (const Json& catalog, const std::string& engine)
{
	const Json& e = Render3Engine (catalog, engine);
	return e["nodes"].IsNumber () ? static_cast<int> (e["nodes"].AsNumber ()) : -1;
}

int Render3OptionCount (const Json& catalog, const std::string& engine)
{
	const int n = static_cast<int> (Render3Engine (catalog, engine)["options"].AsNumber (1));
	return n >= 1 ? n : 1;
}

std::size_t Render3SceneTextMax (const Json& catalog)
{
	const double max = Render3Block (catalog)["limits"]["sceneTextMax"].AsNumber (0);
	return max >= 1 ? static_cast<std::size_t> (max) : kDefaultSceneTextMax;
}

std::vector<std::string> Render3DbEngines (const Json& catalog)
{
	std::vector<std::string> out;
	for (const Json::Member& m : Render3Block (catalog)["historyNames"].Members ())
		if (!m.first.empty ()) out.push_back (m.first);
	if (out.empty ())
		for (const char* id : kDbEnginesFallback) out.emplace_back (id);
	return out;
}

OptionsCheck ValidateRender3 (const Json& catalog, const Render3Options& o)
{
	OptionsCheck bad;
	bad.ok = false;
	const Json& block = Render3Block (catalog);
	if (block.IsNull ()) { bad.field = "engine"; bad.message = "Render 3.0 is not available on this account."; return bad; }
	if (Render3Engine (catalog, o.engine).IsNull ()) { bad.field = "engine"; bad.message = "Unknown engine."; return bad; }
	const bool lightOk = block["lights"].IsArray () ? IdInList (block["lights"], o.light) : IdInFixed (kLights, o.light);
	if (!lightOk) { bad.field = "light"; bad.message = "Invalid light."; return bad; }
	const bool fixturesOk = block["fixtures"].IsArray () ? IdInList (block["fixtures"], o.fixtures) : IdInFixed (kFixtures, o.fixtures);
	if (!fixturesOk) { bad.field = "fixtures"; bad.message = "Invalid light fixtures option."; return bad; }
	return OptionsCheck ();
}

std::string CleanSceneText (const std::string& text, std::size_t maxChars)
{
	std::string out;
	out.reserve (text.size ());
	bool pendingSpace = false;
	for (unsigned char c : text) {
		if (c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v') { pendingSpace = !out.empty (); continue; }
		if (c < 0x20 || c == 0x7F) continue;   // other control characters
		if (pendingSpace) { out.push_back (' '); pendingSpace = false; }
		out.push_back (static_cast<char> (c));
	}
	return TruncateChars (out, maxChars);
}

Render3Reading ParseRender3Read (const Json& data)
{
	Render3Reading r;
	if (!data.IsObject ()) return r;
	const std::string inputUrl = data["inputUrl"].AsString ();
	if (!IsSafeUrl (inputUrl)) return r;
	r.inputUrl = inputUrl;
	const Json& reading = data["reading"];
	r.projectType = reading["projectType"].AsString () == "exterior" ? "exterior" : "interior";
	for (const Json& s : reading["surfaces"].Items ()) {
		if (!s.IsObject ()) continue;
		const std::string nome = Field (s, "nome", 40);
		const std::string surface = Field (s, "surface", 60);
		if (nome.empty () || surface.empty ()) continue;
		Json item = Json::MakeObject ();
		item.Set ("nome", nome);
		item.Set ("material", Field (s, "material", 60));
		item.Set ("surface", surface);
		item.Set ("where", Field (s, "where", 160));
		r.surfaces.Push (std::move (item));
		if (r.surfaces.Size () >= kMaxReadSurfaces) break;
	}
	r.readingOk = data["readingOk"].AsBool (false);
	r.width = static_cast<int> (data["width"].AsNumber (0));
	r.height = static_cast<int> (data["height"].AsNumber (0));
	r.ok = true;
	return r;
}

Json BuildRender3Payload (const Render3Options& o, const Render3Reading& reading, const Json& modelFacts,
							const std::string& clientVersion, std::size_t sceneTextMax)
{
	Json body = Json::MakeObject ();
	body.Set ("inputUrl", reading.inputUrl);
	body.Set ("engine", o.engine);
	body.Set ("light", o.light);
	body.Set ("fixtures", o.fixtures);
	body.Set ("projectType", reading.projectType == "exterior" ? "exterior" : "interior");
	// Material samples come in a later step (Archicad surfaces -> texture);
	// the server preserves every material when the list is empty.
	body.Set ("samples", Json::MakeArray ());
	body.Set ("sceneText", CleanSceneText (o.sceneText, sceneTextMax));
	if (modelFacts.IsObject () && modelFacts.Size () > 0) body.Set ("modelFacts", modelFacts);
	// Declared origin: the server only records it (lib/sketchup/client-info.ts).
	Json client = Json::MakeObject ();
	client.Set ("kind", "archicad");
	if (!clientVersion.empty ()) client.Set ("version", clientVersion);
	body.Set ("client", std::move (client));
	return body;
}

Json Render3OptionsFrom (const Json& data)
{
	Json options = Json::MakeArray ();
	for (const Json& o : data["outputs"].Items ()) {
		const std::string url = o["url"].AsString ();
		if (!IsSafeUrl (url)) continue;
		Json item = Json::MakeObject ();
		item.Set ("outputUrl", url);
		const std::string id = o["renderId"].AsString ();
		item.Set ("renderId", IsUuid (id) ? Json (id) : Json ());
		item.Set ("variant", o["variant"].IsString () ? o["variant"] : Json ());
		options.Push (std::move (item));
	}
	return options;
}

Json SlimCatalogForUi (const Json& catalog)
{
	Json out = Json::MakeObject ();
	const Json& block = Render3Block (catalog);
	if (block.IsNull ()) {
		out.Set ("render3", Json ());
	} else {
		Json r3 = Json::MakeObject ();
		Json engines = Json::MakeArray ();
		for (const Json& e : block["engines"].Items ()) {
			if (e["id"].AsString ().empty ()) continue;
			Json slim = Json::MakeObject ();
			slim.Set ("id", e["id"]);
			slim.Set ("name", e["name"].IsString () ? e["name"] : e["id"]);
			slim.Set ("nodes", e["nodes"]);
			slim.Set ("options", e["options"].IsNumber () ? e["options"] : Json (1));
			engines.Push (std::move (slim));
		}
		r3.Set ("engines", std::move (engines));
		r3.Set ("defaults", block["defaults"].IsObject () ? block["defaults"] : Json::MakeObject ());
		r3.Set ("lights", block["lights"].IsArray () ? block["lights"] : Json::MakeArray ());
		r3.Set ("fixtures", block["fixtures"].IsArray () ? block["fixtures"] : Json::MakeArray ());
		Json limits = Json::MakeObject ();
		limits.Set ("sceneTextMax", static_cast<long long> (Render3SceneTextMax (catalog)));
		r3.Set ("limits", std::move (limits));
		out.Set ("render3", std::move (r3));
	}
	const Json& en = catalog["i18n"]["en"]["render3"];
	Json i18n = Json::MakeObject ();
	i18n.Set ("render3", en.IsObject () ? en : Json::MakeObject ());
	out.Set ("i18n", std::move (i18n));
	return out;
}

} // namespace spacenode
