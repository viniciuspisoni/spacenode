// Renderizar 3.0: catalog access, payload construction and response parsing
// (pure, no I/O). Same server contract as the SketchUp plugin 2.0.0
// (sketchup/spacenode/render3.rb):
//
//   capture -> POST /api/uploads/sign (render-source) -> PUT
//           -> POST /api/render3/read {sourceKey}        (free: normalized print + reading)
//           -> POST /api/render3 {inputUrl, engine, ...} (charged: 1 or 2 options)
//
// The catalog block comes from GET /api/integrations/catalog (v11, `render3`),
// which only carries it for accounts that pass canUseRender3.
#pragma once

#include <cstddef>
#include <string>
#include <vector>

#include "Json.hpp"

namespace spacenode {

struct Render3Options {
	std::string engine;                     // catalog render3.engines[].id
	std::string light = "original";         // original | dia | entardecer | noite
	std::string fixtures = "preserve";      // preserve | on | off
	std::string sceneText;                  // "Acrescentar a cena" (optional)
	static Render3Options FromJson (const Json& j);
};

struct OptionsCheck {
	bool ok = true;
	std::string field;     // first offending field
	std::string message;
};

// What /api/render3/read returned for one captured view.
struct Render3Reading {
	bool ok = false;
	std::string inputUrl;                   // render3-source URL that /api/render3 accepts back
	std::string projectType = "interior";   // interior | exterior (the reading decides)
	Json surfaces = Json::MakeArray ();     // [{nome, material, surface, where}], at most 8
	bool readingOk = false;                 // false: the server fell back to "no surfaces"
	int width = 0;
	int height = 0;
};

constexpr long long kMaxSourceBytes = 15LL * 1024 * 1024;     // 'render-source' upload area
constexpr int kMinRecommendedSidePx = 1024;
constexpr std::size_t kDefaultSceneTextMax = 500;              // RENDER3_SCENE_TEXT_MAX
constexpr std::size_t kMaxReadSurfaces = 8;

// The render3 block, or a Null Json when the catalog has none (or no engines).
const Json& Render3Block (const Json& catalog);
bool HasRender3 (const Json& catalog);
const Json& Render3Engine (const Json& catalog, const std::string& id);   // Null when unknown
int Render3Cost (const Json& catalog, const std::string& engine);          // Nodes per click, -1 when unknown
int Render3OptionCount (const Json& catalog, const std::string& engine);   // images per click, >= 1
std::size_t Render3SceneTextMax (const Json& catalog);
// renders.engine values of the 3.0 engines (history and lost-connection recovery).
std::vector<std::string> Render3DbEngines (const Json& catalog);

// Validates against the catalog (engine, light and fixtures ids).
OptionsCheck ValidateRender3 (const Json& catalog, const Render3Options& options);

// One line, trimmed, capped at maxChars without splitting UTF-8.
std::string CleanSceneText (const std::string& text, std::size_t maxChars);

// Never trusts the shape: only what the panel and /api/render3 use.
Render3Reading ParseRender3Read (const Json& data);

// POST /api/render3 body.
Json BuildRender3Payload (const Render3Options& options, const Render3Reading& reading, const Json& modelFacts,
							const std::string& clientVersion, std::size_t sceneTextMax);

// /api/render3 response -> [{outputUrl, renderId, variant}] (safe URLs only).
Json Render3OptionsFrom (const Json& data);

// Only what the panel needs: the render3 block (or null) + its EN labels.
Json SlimCatalogForUi (const Json& catalog);

} // namespace spacenode
