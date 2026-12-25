//! Offline Excalidraw v2 scene builder/editor, zero-freeze normalizer,
//! and pure-Rust Mermaid-to-Excalidraw converter.
//!
//! Zero external crates beyond `serde`, `serde_json`, `std`, and
//! `notepadxx_desktop::preview::{prepare_mermaid_source, validate_and_summarize_excalidraw}`.

use notepadxx_desktop::preview::{
    prepare_mermaid_source, validate_and_summarize_excalidraw, ExcalidrawPreviewSummary,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

pub const DEFAULT_SCENE_SOURCE: &str = "https://notepadxx.local";
pub const MAX_EXCALIDRAW_ELEMENTS: usize = 10_000;
pub const MAX_MERMAID_NODES: usize = 2_000;
pub const MAX_MERMAID_EDGES: usize = 5_000;
pub const MAX_MERMAID_SUBGRAPHS: usize = 500;
pub const MAX_MERMAID_SUBGRAPH_DEPTH: usize = 64;
const DEFAULT_STROKE_LIGHT: &str = "#1e1e1e";
const DEFAULT_STROKE_DARK: &str = "#d4d4d8";
const DEFAULT_TEXT_DARK: &str = "#f4f4f5";
const DEFAULT_ARROW_DARK: &str = "#e4e4e7";
const DEFAULT_BG_LIGHT: &str = "#ffffff";
const DEFAULT_BG_DARK: &str = "#1e1e1e";

/// Supported Excalidraw primitive and linear element types created by the MCP tools.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ElementKind {
    Rectangle,
    Ellipse,
    Diamond,
    Text,
    Line,
    Arrow,
}

impl ElementKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Rectangle => "rectangle",
            Self::Ellipse => "ellipse",
            Self::Diamond => "diamond",
            Self::Text => "text",
            Self::Line => "line",
            Self::Arrow => "arrow",
        }
    }

    pub fn is_linear(self) -> bool {
        matches!(self, Self::Line | Self::Arrow)
    }
}

/// Binding reference for an arrow/line endpoint.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BindingSpec {
    #[serde(alias = "elementId")]
    pub element_id: String,
    #[serde(default)]
    pub focus: Option<f64>,
    #[serde(default)]
    pub gap: Option<f64>,
}

/// Input specification for creating or updating an Excalidraw element.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ElementSpec {
    pub id: Option<String>,
    #[serde(rename = "type")]
    pub kind: Option<ElementKind>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub angle: Option<f64>,
    pub text: Option<String>,
    /// Convenience label: sets `text` on `text` elements, or attaches a centered
    /// container-bound text element on shapes/arrows.
    pub label: Option<String>,
    pub points: Option<Vec<[f64; 2]>>,
    #[serde(alias = "startBinding")]
    pub start_binding: Option<BindingSpec>,
    #[serde(alias = "endBinding")]
    pub end_binding: Option<BindingSpec>,
    /// Convenience alias for `start_binding` with just an element ID.
    #[serde(alias = "fromId")]
    pub from_id: Option<String>,
    /// Convenience alias for `end_binding` with just an element ID.
    #[serde(alias = "toId")]
    pub to_id: Option<String>,
    #[serde(alias = "containerId")]
    pub container_id: Option<String>,
    #[serde(alias = "groupIds")]
    pub group_ids: Option<Vec<String>>,
    #[serde(alias = "strokeColor")]
    pub stroke_color: Option<String>,
    #[serde(alias = "backgroundColor")]
    pub background_color: Option<String>,
    #[serde(alias = "fillStyle")]
    pub fill_style: Option<String>,
    #[serde(alias = "strokeWidth")]
    pub stroke_width: Option<f64>,
    #[serde(alias = "strokeStyle")]
    pub stroke_style: Option<String>,
    pub roughness: Option<f64>,
    pub opacity: Option<f64>,
    #[serde(alias = "fontSize")]
    pub font_size: Option<f64>,
    #[serde(alias = "fontFamily")]
    pub font_family: Option<u32>,
    #[serde(alias = "textAlign")]
    pub text_align: Option<String>,
    #[serde(alias = "verticalAlign")]
    pub vertical_align: Option<String>,
    #[serde(alias = "startArrowhead")]
    pub start_arrowhead: Option<String>,
    #[serde(alias = "endArrowhead")]
    pub end_arrowhead: Option<String>,
    pub roundness: Option<Value>,
}

/// Draw operation mode for `draw_excalidraw_elements`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DrawMode {
    #[default]
    Append,
    Upsert,
    Replace,
}

/// In-memory representation of an `.excalidraw` v2 document preserving extra keys.
#[derive(Debug, Clone)]
pub struct ExcalidrawScene {
    pub doc_type: String,
    pub version: u32,
    pub source: String,
    pub elements: Vec<Value>,
    pub app_state: Map<String, Value>,
    pub files: Map<String, Value>,
    pub extra: Map<String, Value>,
}

impl ExcalidrawScene {
    /// Creates an empty `.excalidraw` v2 scene with normalized `appState` and `files`.
    pub fn new(
        source: Option<&str>,
        theme: Option<&str>,
        view_background_color: Option<&str>,
    ) -> Self {
        let theme_str = match theme.map(str::trim).filter(|s| !s.is_empty()) {
            Some("dark") => "dark",
            _ => "light",
        };
        let bg = view_background_color
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(if theme_str == "dark" {
                DEFAULT_BG_DARK
            } else {
                DEFAULT_BG_LIGHT
            });

        let mut app_state = Map::new();
        app_state.insert("gridSize".to_string(), Value::Null);
        app_state.insert("viewBackgroundColor".to_string(), json!(bg));
        app_state.insert("theme".to_string(), json!(theme_str));

        Self {
            doc_type: "excalidraw".to_string(),
            version: 2,
            source: source
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(DEFAULT_SCENE_SOURCE)
                .to_string(),
            elements: Vec::new(),
            app_state,
            files: Map::new(),
            extra: Map::new(),
        }
    }

    /// Parses and validates an `.excalidraw` v2 JSON payload.
    pub fn from_json_str(raw: &str) -> Result<Self, String> {
        validate_and_summarize_excalidraw(raw).map_err(|e| e.to_string())?;
        let val: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
        let obj = val
            .as_object()
            .ok_or_else(|| "Excalidraw payload must be a JSON object".to_string())?;

        let doc_type = obj
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("excalidraw")
            .to_string();
        if doc_type != "excalidraw" {
            return Err(format!("Invalid Excalidraw document type: {doc_type}"));
        }

        let version = obj
            .get("version")
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
            .unwrap_or(2);

        let source = obj
            .get("source")
            .and_then(Value::as_str)
            .unwrap_or(DEFAULT_SCENE_SOURCE)
            .to_string();

        let elements = obj
            .get("elements")
            .and_then(Value::as_array)
            .cloned()
            .ok_or_else(|| "Excalidraw payload missing elements array".to_string())?;

        let app_state = obj
            .get("appState")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_else(|| {
                let mut m = Map::new();
                m.insert("gridSize".to_string(), Value::Null);
                m.insert("viewBackgroundColor".to_string(), json!(DEFAULT_BG_LIGHT));
                m.insert("theme".to_string(), json!("light"));
                m
            });

        let files = obj
            .get("files")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();

        let mut extra = Map::new();
        for (k, v) in obj {
            if !matches!(
                k.as_str(),
                "type" | "version" | "source" | "elements" | "appState" | "files"
            ) {
                extra.insert(k.clone(), v.clone());
            }
        }

        Ok(Self {
            doc_type,
            version,
            source,
            elements,
            app_state,
            files,
            extra,
        })
    }

    pub fn theme(&self) -> &str {
        self.app_state
            .get("theme")
            .and_then(Value::as_str)
            .unwrap_or("light")
    }

    /// Applies zero-freeze normalization to all elements in this scene.
    pub fn normalize(&mut self) {
        self.doc_type = "excalidraw".to_string();
        if self.version == 0 {
            self.version = 2;
        }
        if self.source.trim().is_empty() {
            self.source = DEFAULT_SCENE_SOURCE.to_string();
        }
        if !self.app_state.contains_key("viewBackgroundColor") {
            let bg = if self.theme() == "dark" {
                DEFAULT_BG_DARK
            } else {
                DEFAULT_BG_LIGHT
            };
            self.app_state
                .insert("viewBackgroundColor".to_string(), json!(bg));
        }
        if !self.app_state.contains_key("gridSize") {
            self.app_state.insert("gridSize".to_string(), Value::Null);
        }
        self.elements = normalize_elements(std::mem::take(&mut self.elements));
    }

    /// Serializes the scene to JSON and validates via `validate_and_summarize_excalidraw`.
    pub fn to_json_validated(
        &self,
        pretty: bool,
    ) -> Result<(String, ExcalidrawPreviewSummary), String> {
        let mut root = self.extra.clone();
        root.insert("type".to_string(), json!(self.doc_type));
        root.insert("version".to_string(), json!(self.version));
        root.insert("source".to_string(), json!(self.source));
        root.insert("elements".to_string(), Value::Array(self.elements.clone()));
        root.insert(
            "appState".to_string(),
            Value::Object(self.app_state.clone()),
        );
        root.insert("files".to_string(), Value::Object(self.files.clone()));

        let value = Value::Object(root);
        let text = if pretty {
            serde_json::to_string_pretty(&value)
        } else {
            serde_json::to_string(&value)
        }
        .map_err(|e| e.to_string())?;

        let summary = validate_and_summarize_excalidraw(&text).map_err(|e| e.to_string())?;
        Ok((text, summary))
    }

    /// Applies element specs (`append`, `upsert`, or `replace`), optional deletions, and grouping,
    /// then normalizes the entire scene.
    pub fn apply_draw(
        &mut self,
        specs: &[ElementSpec],
        mode: DrawMode,
        delete_ids: &[String],
        group_element_ids: &[String],
        group_id: Option<&str>,
    ) -> Result<DrawOutcome, String> {
        if specs.len() > MAX_EXCALIDRAW_ELEMENTS {
            return Err(format!(
                "Cannot draw {} elements: exceeds maximum scene limit ({MAX_EXCALIDRAW_ELEMENTS})",
                specs.len()
            ));
        }
        if mode == DrawMode::Replace {
            self.elements.clear();
        }

        let mut deleted_ids = Vec::new();
        if !delete_ids.is_empty() {
            let del_set: HashSet<&str> = delete_ids.iter().map(String::as_str).collect();
            self.elements.retain(|el| {
                let id = el.get("id").and_then(Value::as_str).unwrap_or("");
                if del_set.contains(id) {
                    deleted_ids.push(id.to_string());
                    false
                } else {
                    true
                }
            });
        }

        let mut existing_index: HashMap<String, usize> = HashMap::new();
        let mut used_ids: HashSet<String> = HashSet::new();
        for (idx, el) in self.elements.iter().enumerate() {
            if let Some(id) = el.get("id").and_then(Value::as_str) {
                existing_index.insert(id.to_string(), idx);
                used_ids.insert(id.to_string());
            }
        }

        let is_dark = self.theme() == "dark";
        let mut added_ids = Vec::new();
        let mut updated_ids = Vec::new();
        struct PendingLabel {
            parent_id: String,
            text: String,
            font_size: Option<f64>,
            font_family: Option<u32>,
            stroke_color: Option<String>,
        }
        let mut pending_labels: Vec<PendingLabel> = Vec::new();

        for spec in specs {
            let requested_id = spec
                .id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            if mode == DrawMode::Upsert {
                if let Some(ref req_id) = requested_id {
                    if let Some(&idx) = existing_index.get(req_id) {
                        let existing_obj = self.elements[idx]
                            .as_object()
                            .ok_or_else(|| "Existing element is not a JSON object".to_string())?
                            .clone();
                        let updated_obj = patch_element_from_spec(existing_obj, spec, is_dark)?;
                        self.elements[idx] = Value::Object(updated_obj);
                        updated_ids.push(req_id.clone());
                        if let Some(lbl) = spec.label.as_deref().filter(|s| !s.is_empty()) {
                            let kind_str = self.elements[idx]
                                .get("type")
                                .and_then(Value::as_str)
                                .unwrap_or("");
                            if kind_str != "text" {
                                pending_labels.push(PendingLabel {
                                    parent_id: req_id.clone(),
                                    text: lbl.to_string(),
                                    font_size: spec.font_size,
                                    font_family: spec.font_family,
                                    stroke_color: spec.stroke_color.clone(),
                                });
                            }
                        }
                        continue;
                    }
                }
            }

            let kind = spec.kind.ok_or_else(|| {
                "New element requires 'type' (rectangle, ellipse, diamond, text, line, arrow)"
                    .to_string()
            })?;

            let elem_id = match requested_id {
                Some(id) => allocate_unique_id(&id, &mut used_ids),
                None => allocate_next_id("el", &mut used_ids),
            };

            let mut obj = build_element_object(&elem_id, kind, spec, is_dark);

            // Auto-compute edge-to-edge points for bound arrows if points were omitted.
            if kind == ElementKind::Arrow && spec.points.is_none() {
                let start_target = obj
                    .get("startBinding")
                    .and_then(|b| b.get("elementId"))
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let end_target = obj
                    .get("endBinding")
                    .and_then(|b| b.get("elementId"))
                    .and_then(Value::as_str)
                    .map(str::to_string);

                if start_target.is_some() || end_target.is_some() {
                    let start_bounds = start_target
                        .as_deref()
                        .and_then(|tid| find_element_bounds(&self.elements, tid));
                    let end_bounds = end_target
                        .as_deref()
                        .and_then(|tid| find_element_bounds(&self.elements, tid));

                    if let (Some(sb), Some(eb)) = (start_bounds, end_bounds) {
                        let (sx, sy, ex, ey) = compute_anchor_segment(sb, eb);
                        let dx = ex - sx;
                        let dy = ey - sy;
                        obj.insert("x".to_string(), json!(sx));
                        obj.insert("y".to_string(), json!(sy));
                        obj.insert("points".to_string(), json!([[0.0, 0.0], [dx, dy]]));
                        obj.insert("width".to_string(), json!(dx.abs()));
                        obj.insert("height".to_string(), json!(dy.abs()));
                    }
                }
            }

            if self.elements.len() >= MAX_EXCALIDRAW_ELEMENTS {
                return Err(format!(
                    "Scene exceeds maximum Excalidraw element limit ({MAX_EXCALIDRAW_ELEMENTS})"
                ));
            }
            existing_index.insert(elem_id.clone(), self.elements.len());
            self.elements.push(Value::Object(obj));
            added_ids.push(elem_id.clone());

            if kind != ElementKind::Text {
                if let Some(lbl) = spec.label.as_deref().filter(|s| !s.is_empty()) {
                    pending_labels.push(PendingLabel {
                        parent_id: elem_id,
                        text: lbl.to_string(),
                        font_size: spec.font_size,
                        font_family: spec.font_family,
                        stroke_color: spec.stroke_color.clone(),
                    });
                }
            }
        }

        // Attach centered bound text elements for any `label` convenience fields.
        for pending in pending_labels {
            let PendingLabel {
                parent_id,
                text: label_text,
                font_size,
                font_family,
                stroke_color,
            } = pending;
            // Remove previous bound text for this parent when upserting a new label.
            self.elements.retain(|el| {
                let is_child_text = el.get("type").and_then(Value::as_str) == Some("text")
                    && el.get("containerId").and_then(Value::as_str) == Some(parent_id.as_str());
                !is_child_text
            });

            if let Some(bounds) = find_element_bounds(&self.elements, &parent_id) {
                if self.elements.len() >= MAX_EXCALIDRAW_ELEMENTS {
                    return Err(format!(
                        "Scene exceeds maximum Excalidraw element limit ({MAX_EXCALIDRAW_ELEMENTS})"
                    ));
                }
                let text_id = allocate_unique_id(&format!("{parent_id}-label"), &mut used_ids);
                let fs = font_size
                    .filter(|v| v.is_finite() && *v > 0.0)
                    .unwrap_or(16.0);
                let (tw, th) = estimate_text_dimensions(&label_text, fs);
                let tx = bounds.x + (bounds.width - tw) / 2.0;
                let ty = bounds.y + (bounds.height - th) / 2.0;
                let label_spec = ElementSpec {
                    x: Some(tx),
                    y: Some(ty),
                    width: Some(tw),
                    height: Some(th),
                    text: Some(label_text),
                    container_id: Some(parent_id),
                    font_size: Some(fs),
                    font_family,
                    text_align: Some("center".to_string()),
                    vertical_align: Some("middle".to_string()),
                    stroke_color,
                    ..Default::default()
                };
                let text_obj =
                    build_element_object(&text_id, ElementKind::Text, &label_spec, is_dark);
                self.elements.push(Value::Object(text_obj));
                added_ids.push(text_id);
            }
        }

        // Optional explicit grouping across existing/newly added elements.
        if !group_element_ids.is_empty() {
            let gid = group_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| allocate_next_id("group", &mut used_ids));
            let target_set: HashSet<&str> = group_element_ids.iter().map(String::as_str).collect();
            for el in &mut self.elements {
                if let Some(obj) = el.as_object_mut() {
                    let id = obj.get("id").and_then(Value::as_str).unwrap_or("");
                    if target_set.contains(id) {
                        let mut gids = extract_string_list(obj.get("groupIds"));
                        if !gids.iter().any(|g| g == &gid) {
                            gids.push(gid.clone());
                        }
                        obj.insert("groupIds".to_string(), json!(gids));
                    }
                }
            }
        }

        self.normalize();

        Ok(DrawOutcome {
            added_ids,
            updated_ids,
            deleted_ids,
        })
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DrawOutcome {
    pub added_ids: Vec<String>,
    pub updated_ids: Vec<String>,
    pub deleted_ids: Vec<String>,
}

/// Zero-freeze diagnostics computed before normalization.
#[derive(Debug, Clone, Default, Serialize)]
pub struct SceneDiagnostics {
    pub locked_count: usize,
    pub duplicate_id_count: usize,
    pub non_finite_number_count: usize,
    pub non_zero_origin_linear_count: usize,
    pub non_two_point_bound_arrow_count: usize,
    pub dangling_binding_count: usize,
    pub missing_reciprocal_bound_count: usize,
}

impl SceneDiagnostics {
    pub fn issue_count(&self) -> usize {
        self.locked_count
            + self.duplicate_id_count
            + self.non_finite_number_count
            + self.non_zero_origin_linear_count
            + self.non_two_point_bound_arrow_count
            + self.dangling_binding_count
            + self.missing_reciprocal_bound_count
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct SceneBounds {
    pub min_x: f64,
    pub min_y: f64,
    pub max_x: f64,
    pub max_y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SceneInspection {
    pub valid: bool,
    pub version: u32,
    pub source: String,
    pub element_count: usize,
    pub non_deleted_count: usize,
    pub app_state_theme: Option<String>,
    pub type_counts: BTreeMap<String, usize>,
    pub bounds: Option<SceneBounds>,
    pub groups: BTreeMap<String, usize>,
    pub diagnostics: SceneDiagnostics,
    pub elements: Vec<Value>,
}

/// Inspects an `.excalidraw` v2 JSON payload, returning metrics, bounds, groups,
/// and zero-freeze integrity diagnostics.
pub fn inspect_scene(
    raw: &str,
    include_elements: bool,
    include_deleted: bool,
) -> Result<SceneInspection, String> {
    let summary = validate_and_summarize_excalidraw(raw).map_err(|e| e.to_string())?;
    let scene = ExcalidrawScene::from_json_str(raw)?;

    let mut type_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut groups: BTreeMap<String, usize> = BTreeMap::new();
    let mut diagnostics = SceneDiagnostics::default();

    let mut seen_ids = HashSet::new();
    let mut valid_ids = HashSet::new();
    for el in &scene.elements {
        if let Some(obj) = el.as_object() {
            let is_del = obj.get("isDeleted").and_then(Value::as_bool) == Some(true);
            if let Some(id) = obj
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                if !seen_ids.insert(id.to_string()) {
                    diagnostics.duplicate_id_count += 1;
                }
                if !is_del {
                    valid_ids.insert(id.to_string());
                }
            }
        }
    }

    let mut expected_bound_refs: HashMap<String, HashSet<String>> = HashMap::new();
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    let mut has_bounds = false;
    let mut compact_elements = Vec::new();

    for el in &scene.elements {
        let Some(obj) = el.as_object() else {
            continue;
        };
        let is_del = obj.get("isDeleted").and_then(Value::as_bool) == Some(true);
        let elem_id = obj.get("id").and_then(Value::as_str).unwrap_or("");
        let elem_type = obj.get("type").and_then(Value::as_str).unwrap_or("unknown");

        if obj.get("locked").and_then(Value::as_bool) == Some(true) {
            diagnostics.locked_count += 1;
        }
        for key in ["x", "y", "width", "height", "angle"] {
            if let Some(v) = obj.get(key) {
                if !v.as_f64().is_some_and(f64::is_finite) {
                    diagnostics.non_finite_number_count += 1;
                }
            }
        }

        if !is_del {
            *type_counts.entry(elem_type.to_string()).or_insert(0) += 1;
            for gid in extract_string_list(obj.get("groupIds")) {
                *groups.entry(gid).or_insert(0) += 1;
            }
            if let Some(b) = element_obj_bounds(obj) {
                has_bounds = true;
                min_x = min_x.min(b.x);
                min_y = min_y.min(b.y);
                max_x = max_x.max(b.x + b.width);
                max_y = max_y.max(b.y + b.height);
            }

            if elem_type == "arrow" || elem_type == "line" {
                let pts = obj.get("points").and_then(Value::as_array);
                if let Some(arr) = pts {
                    if let Some(first) = arr.first().and_then(Value::as_array) {
                        let px = first.first().and_then(Value::as_f64).unwrap_or(0.0);
                        let py = first.get(1).and_then(Value::as_f64).unwrap_or(0.0);
                        if px != 0.0 || py != 0.0 {
                            diagnostics.non_zero_origin_linear_count += 1;
                        }
                    }
                }
                let start_id = obj
                    .get("startBinding")
                    .and_then(|b| b.get("elementId"))
                    .and_then(Value::as_str);
                let end_id = obj
                    .get("endBinding")
                    .and_then(|b| b.get("elementId"))
                    .and_then(Value::as_str);
                if let Some(sid) = start_id {
                    if !valid_ids.contains(sid) {
                        diagnostics.dangling_binding_count += 1;
                    } else if !elem_id.is_empty() {
                        expected_bound_refs
                            .entry(sid.to_string())
                            .or_default()
                            .insert(elem_id.to_string());
                    }
                }
                if let Some(eid) = end_id {
                    if !valid_ids.contains(eid) {
                        diagnostics.dangling_binding_count += 1;
                    } else if !elem_id.is_empty() {
                        expected_bound_refs
                            .entry(eid.to_string())
                            .or_default()
                            .insert(elem_id.to_string());
                    }
                }
                if elem_type == "arrow" && (start_id.is_some() || end_id.is_some()) {
                    let pt_len = pts.map_or(0, Vec::len);
                    if pt_len != 2 {
                        diagnostics.non_two_point_bound_arrow_count += 1;
                    }
                }
            } else if elem_type == "text" {
                if let Some(cid) = obj
                    .get("containerId")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    if !valid_ids.contains(cid) {
                        diagnostics.dangling_binding_count += 1;
                    } else if !elem_id.is_empty() {
                        expected_bound_refs
                            .entry(cid.to_string())
                            .or_default()
                            .insert(elem_id.to_string());
                    }
                }
            }

            if let Some(bound_arr) = obj.get("boundElements").and_then(Value::as_array) {
                for b in bound_arr {
                    if let Some(bid) = b.get("id").and_then(Value::as_str) {
                        if !valid_ids.contains(bid) {
                            diagnostics.dangling_binding_count += 1;
                        }
                    }
                }
            }
        }

        if include_elements && (include_deleted || !is_del) {
            compact_elements.push(compact_element_summary(obj));
        }
    }

    // Check missing reciprocal boundElements.
    for (target_id, expected_children) in expected_bound_refs {
        let existing_children: HashSet<String> = scene
            .elements
            .iter()
            .filter_map(Value::as_object)
            .find(|obj| obj.get("id").and_then(Value::as_str) == Some(target_id.as_str()))
            .and_then(|obj| obj.get("boundElements"))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|b| b.get("id").and_then(Value::as_str).map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();

        for child in expected_children {
            if !existing_children.contains(&child) {
                diagnostics.missing_reciprocal_bound_count += 1;
            }
        }
    }

    let bounds = if has_bounds {
        Some(SceneBounds {
            min_x,
            min_y,
            max_x,
            max_y,
            width: (max_x - min_x).max(0.0),
            height: (max_y - min_y).max(0.0),
        })
    } else {
        None
    };

    Ok(SceneInspection {
        valid: true,
        version: summary.version,
        source: scene.source,
        element_count: summary.element_count,
        non_deleted_count: summary.non_deleted_count,
        app_state_theme: summary.app_state_theme,
        type_counts,
        bounds,
        groups,
        diagnostics,
        elements: compact_elements,
    })
}

fn compact_element_summary(obj: &Map<String, Value>) -> Value {
    let mut out = Map::new();
    for key in [
        "id",
        "type",
        "x",
        "y",
        "width",
        "height",
        "angle",
        "text",
        "containerId",
        "groupIds",
        "locked",
        "isDeleted",
        "startBinding",
        "endBinding",
        "boundElements",
    ] {
        if let Some(v) = obj.get(key) {
            if !v.is_null() {
                out.insert(key.to_string(), v.clone());
            }
        }
    }
    Value::Object(out)
}

/// Zero-freeze normalization matching `src/lib/mermaid-excalidraw.ts` and `src/lib/excalidraw-library.ts`:
/// - Unique non-empty element IDs
/// - `locked: false`, finite coordinates/dimensions/angle/styling
/// - `points[0] == [0, 0]` (shifting `(x, y)` and offsetting all points)
/// - Dangling `startBinding` / `endBinding` / `containerId` / `boundElements` cleanup
/// - 2-point bound arrows (`[[0, 0], [dx, dy]]`)
/// - Reciprocal `boundElements` on parent shapes/arrows
pub fn normalize_elements(raw_elements: Vec<Value>) -> Vec<Value> {
    if raw_elements.is_empty() {
        return Vec::new();
    }

    let capped_len = raw_elements.len().min(MAX_EXCALIDRAW_ELEMENTS);
    let mut used_ids = HashSet::new();
    let mut pre: Vec<Map<String, Value>> = Vec::with_capacity(capped_len);

    // Pass 0: filter non-objects, ensure unique valid IDs, finite numeric defaults, `locked: false`.
    for (idx, raw) in raw_elements
        .into_iter()
        .take(MAX_EXCALIDRAW_ELEMENTS)
        .enumerate()
    {
        let Some(mut obj) = raw.as_object().cloned() else {
            continue;
        };

        let raw_id = obj
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("el-{}", idx + 1));
        let id = allocate_unique_id(&raw_id, &mut used_ids);
        obj.insert("id".to_string(), json!(id));

        let raw_type = obj
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("rectangle")
            .to_string();
        let elem_type = if raw_type == "draw" {
            "line".to_string()
        } else {
            raw_type
        };
        obj.insert("type".to_string(), json!(elem_type));

        let x = finite_or(obj.get("x"), 0.0);
        let y = finite_or(obj.get("y"), 0.0);
        let width = finite_or(obj.get("width"), 100.0);
        let height = finite_or(obj.get("height"), 100.0);
        let angle = finite_or(obj.get("angle"), 0.0);
        obj.insert("x".to_string(), json!(x));
        obj.insert("y".to_string(), json!(y));
        obj.insert("width".to_string(), json!(width));
        obj.insert("height".to_string(), json!(height));
        obj.insert("angle".to_string(), json!(angle));

        let is_deleted = obj
            .get("isDeleted")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        obj.insert("isDeleted".to_string(), json!(is_deleted));
        obj.insert("locked".to_string(), json!(false));

        ensure_string_field(&mut obj, "strokeColor", DEFAULT_STROKE_LIGHT);
        ensure_string_field(&mut obj, "backgroundColor", "transparent");
        ensure_string_field(&mut obj, "fillStyle", "solid");
        ensure_string_field(&mut obj, "strokeStyle", "solid");

        let stroke_w = positive_finite_or(obj.get("strokeWidth"), 2.0);
        let roughness = finite_non_neg_or(obj.get("roughness"), 1.0);
        let opacity = finite_or(obj.get("opacity"), 100.0).clamp(0.0, 100.0);
        obj.insert("strokeWidth".to_string(), json!(stroke_w));
        obj.insert("roughness".to_string(), json!(roughness));
        obj.insert("opacity".to_string(), json!(opacity));

        let gids = extract_string_list(obj.get("groupIds"));
        obj.insert("groupIds".to_string(), json!(gids));
        if !obj.contains_key("frameId") {
            obj.insert("frameId".to_string(), Value::Null);
        }
        if !obj.contains_key("roundness") {
            let roundness = match elem_type.as_str() {
                "arrow" | "line" | "diamond" => json!({ "type": 2 }),
                _ => Value::Null,
            };
            obj.insert("roundness".to_string(), roundness);
        }

        let seed = obj
            .get("seed")
            .and_then(Value::as_u64)
            .filter(|&s| s > 0)
            .unwrap_or_else(|| deterministic_seed(&id, 0x9e37_79b9));
        let version = obj
            .get("version")
            .and_then(Value::as_u64)
            .filter(|&v| v > 0)
            .unwrap_or(1);
        let version_nonce = obj
            .get("versionNonce")
            .and_then(Value::as_u64)
            .filter(|&v| v > 0)
            .unwrap_or_else(|| deterministic_seed(&id, 0x85eb_ca6b));
        let updated = obj
            .get("updated")
            .and_then(Value::as_u64)
            .filter(|&v| v > 0)
            .unwrap_or(1);
        obj.insert("seed".to_string(), json!(seed));
        obj.insert("version".to_string(), json!(version));
        obj.insert("versionNonce".to_string(), json!(version_nonce));
        obj.insert("updated".to_string(), json!(updated));
        if !obj.contains_key("link") {
            obj.insert("link".to_string(), Value::Null);
        }

        if elem_type == "text" {
            let text_val = obj
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let orig_val = obj
                .get("originalText")
                .and_then(Value::as_str)
                .unwrap_or(&text_val)
                .to_string();
            obj.insert("text".to_string(), json!(text_val));
            obj.insert("originalText".to_string(), json!(orig_val));
            obj.insert(
                "fontSize".to_string(),
                json!(positive_finite_or(obj.get("fontSize"), 20.0)),
            );
            let ff = obj
                .get("fontFamily")
                .and_then(Value::as_u64)
                .filter(|&v| v > 0)
                .unwrap_or(1);
            obj.insert("fontFamily".to_string(), json!(ff));
            ensure_string_field(&mut obj, "textAlign", "left");
            ensure_string_field(&mut obj, "verticalAlign", "top");
            let auto_resize = obj
                .get("autoResize")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            obj.insert("autoResize".to_string(), json!(auto_resize));
            obj.insert(
                "lineHeight".to_string(),
                json!(positive_finite_or(obj.get("lineHeight"), 1.25)),
            );
            if !obj.contains_key("containerId") {
                obj.insert("containerId".to_string(), Value::Null);
            }
        } else {
            // Never leak containerId on non-text elements (breaks Excalidraw hit-testing/drag).
            obj.remove("containerId");
        }

        pre.push(obj);
    }

    let valid_ids: HashSet<String> = pre
        .iter()
        .filter(|obj| obj.get("isDeleted").and_then(Value::as_bool) != Some(true))
        .filter_map(|obj| obj.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();

    // Map target element ID -> reciprocal bound references `(child_id, child_type)`.
    let mut reciprocal_refs: HashMap<String, Vec<(String, String)>> = HashMap::new();

    // Pass 1: sanitize linear elements (points, origin shift, bindings, 2-point bound arrows)
    // and text container bindings.
    for obj in &mut pre {
        let id = obj
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let elem_type = obj
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let is_deleted = obj.get("isDeleted").and_then(Value::as_bool) == Some(true);

        if elem_type == "text" {
            let valid_container = obj
                .get("containerId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|cid| !cid.is_empty() && *cid != id && valid_ids.contains(*cid))
                .map(str::to_string);

            if let Some(ref cid) = valid_container {
                obj.insert("containerId".to_string(), json!(cid));
                if !is_deleted {
                    reciprocal_refs
                        .entry(cid.clone())
                        .or_default()
                        .push((id.clone(), "text".to_string()));
                }
            } else {
                obj.insert("containerId".to_string(), Value::Null);
            }
        } else if elem_type == "arrow" || elem_type == "line" {
            let mut x = finite_or(obj.get("x"), 0.0);
            let mut y = finite_or(obj.get("y"), 0.0);
            let w = finite_or(obj.get("width"), 100.0);
            let h = finite_or(obj.get("height"), 0.0);

            let mut points = parse_points(obj.get("points"));
            if points.len() < 2 {
                let fallback_dx = if w != 0.0 || h != 0.0 { w } else { 100.0 };
                points = vec![[0.0, 0.0], [fallback_dx, h]];
            }

            let [ox, oy] = points[0];
            if ox != 0.0 || oy != 0.0 {
                x += ox;
                y += oy;
                for pt in &mut points {
                    pt[0] -= ox;
                    pt[1] -= oy;
                }
            }
            points[0] = [0.0, 0.0];

            let start_binding = sanitize_binding(obj.get("startBinding"), &id, &valid_ids);
            let end_binding = sanitize_binding(obj.get("endBinding"), &id, &valid_ids);

            if elem_type == "arrow" && (start_binding.is_some() || end_binding.is_some()) {
                let last = *points.last().unwrap_or(&[100.0, 0.0]);
                points = vec![[0.0, 0.0], last];
            }

            if !is_deleted {
                if let Some(ref sb) = start_binding {
                    if let Some(tid) = sb.get("elementId").and_then(Value::as_str) {
                        reciprocal_refs
                            .entry(tid.to_string())
                            .or_default()
                            .push((id.clone(), elem_type.clone()));
                    }
                }
                if let Some(ref eb) = end_binding {
                    if let Some(tid) = eb.get("elementId").and_then(Value::as_str) {
                        reciprocal_refs
                            .entry(tid.to_string())
                            .or_default()
                            .push((id.clone(), elem_type.clone()));
                    }
                }
            }

            let (bbox_w, bbox_h) = points_extent(&points);
            obj.insert("x".to_string(), json!(x));
            obj.insert("y".to_string(), json!(y));
            obj.insert("width".to_string(), json!(bbox_w));
            obj.insert("height".to_string(), json!(bbox_h));
            obj.insert("points".to_string(), json!(points));
            obj.insert(
                "startBinding".to_string(),
                start_binding.map_or(Value::Null, Value::Object),
            );
            obj.insert(
                "endBinding".to_string(),
                end_binding.map_or(Value::Null, Value::Object),
            );
            if !obj.contains_key("lastCommittedPoint") {
                obj.insert("lastCommittedPoint".to_string(), Value::Null);
            }
            if !obj.contains_key("startArrowhead") {
                obj.insert("startArrowhead".to_string(), Value::Null);
            }
            if !obj.contains_key("endArrowhead") {
                obj.insert(
                    "endArrowhead".to_string(),
                    if elem_type == "arrow" {
                        json!("arrow")
                    } else {
                        Value::Null
                    },
                );
            }
            let elbowed = obj.get("elbowed").and_then(Value::as_bool).unwrap_or(false);
            obj.insert("elbowed".to_string(), json!(elbowed));
        }
    }

    // Pass 2: clean dangling boundElements and enforce reciprocal boundElements.
    for obj in &mut pre {
        let id = obj
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let mut bound_list: Vec<Value> = Vec::new();
        let mut seen_bound = HashSet::new();

        if let Some(arr) = obj.get("boundElements").and_then(Value::as_array) {
            for item in arr {
                let Some(b_obj) = item.as_object() else {
                    continue;
                };
                let Some(bid) = b_obj.get("id").and_then(Value::as_str) else {
                    continue;
                };
                if valid_ids.contains(bid) && bid != id && seen_bound.insert(bid.to_string()) {
                    let btype = b_obj.get("type").and_then(Value::as_str).unwrap_or("arrow");
                    bound_list.push(json!({ "id": bid, "type": btype }));
                }
            }
        }

        if let Some(refs) = reciprocal_refs.get(&id) {
            for (child_id, child_type) in refs {
                if seen_bound.insert(child_id.clone()) {
                    bound_list.push(json!({ "id": child_id, "type": child_type }));
                }
            }
        }

        obj.insert(
            "boundElements".to_string(),
            if bound_list.is_empty() {
                Value::Null
            } else {
                Value::Array(bound_list)
            },
        );
    }

    pre.into_iter().map(Value::Object).collect()
}

fn sanitize_binding(
    val: Option<&Value>,
    self_id: &str,
    valid_ids: &HashSet<String>,
) -> Option<Map<String, Value>> {
    let obj = val?.as_object()?;
    let target = obj.get("elementId").and_then(Value::as_str)?;
    if target.is_empty() || target == self_id || !valid_ids.contains(target) {
        return None;
    }
    let mut out = Map::new();
    out.insert("elementId".to_string(), json!(target));
    out.insert("focus".to_string(), json!(finite_or(obj.get("focus"), 0.0)));
    out.insert("gap".to_string(), json!(finite_or(obj.get("gap"), 1.0)));
    Some(out)
}

fn parse_points(val: Option<&Value>) -> Vec<[f64; 2]> {
    let Some(arr) = val.and_then(Value::as_array) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|pt| {
            let pair = pt.as_array()?;
            if pair.len() < 2 {
                return None;
            }
            let x = pair[0].as_f64().filter(|v| v.is_finite()).unwrap_or(0.0);
            let y = pair[1].as_f64().filter(|v| v.is_finite()).unwrap_or(0.0);
            Some([x, y])
        })
        .collect()
}

fn points_extent(points: &[[f64; 2]]) -> (f64, f64) {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for &[px, py] in points {
        min_x = min_x.min(px);
        min_y = min_y.min(py);
        max_x = max_x.max(px);
        max_y = max_y.max(py);
    }
    if min_x.is_finite() && min_y.is_finite() {
        ((max_x - min_x).max(0.0), (max_y - min_y).max(0.0))
    } else {
        (0.0, 0.0)
    }
}

fn build_element_object(
    id: &str,
    kind: ElementKind,
    spec: &ElementSpec,
    is_dark: bool,
) -> Map<String, Value> {
    let mut obj = Map::new();
    obj.insert("id".to_string(), json!(id));
    obj.insert("type".to_string(), json!(kind.as_str()));

    let x = spec.x.filter(|v| v.is_finite()).unwrap_or(0.0);
    let y = spec.y.filter(|v| v.is_finite()).unwrap_or(0.0);
    let default_w = if kind == ElementKind::Text {
        let txt = spec.text.as_deref().or(spec.label.as_deref()).unwrap_or("");
        let fs = spec
            .font_size
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(20.0);
        estimate_text_dimensions(txt, fs).0
    } else if kind.is_linear() {
        100.0
    } else {
        140.0
    };
    let default_h = if kind == ElementKind::Text {
        let txt = spec.text.as_deref().or(spec.label.as_deref()).unwrap_or("");
        let fs = spec
            .font_size
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(20.0);
        estimate_text_dimensions(txt, fs).1
    } else if kind.is_linear() {
        0.0
    } else {
        64.0
    };

    let width = spec.width.filter(|v| v.is_finite()).unwrap_or(default_w);
    let height = spec.height.filter(|v| v.is_finite()).unwrap_or(default_h);
    let angle = spec.angle.filter(|v| v.is_finite()).unwrap_or(0.0);

    let default_stroke = if is_dark {
        match kind {
            ElementKind::Text => DEFAULT_TEXT_DARK,
            ElementKind::Arrow | ElementKind::Line => DEFAULT_ARROW_DARK,
            _ => DEFAULT_STROKE_DARK,
        }
    } else {
        DEFAULT_STROKE_LIGHT
    };

    obj.insert("x".to_string(), json!(x));
    obj.insert("y".to_string(), json!(y));
    obj.insert("width".to_string(), json!(width));
    obj.insert("height".to_string(), json!(height));
    obj.insert("angle".to_string(), json!(angle));
    obj.insert(
        "strokeColor".to_string(),
        json!(spec.stroke_color.as_deref().unwrap_or(default_stroke)),
    );
    obj.insert(
        "backgroundColor".to_string(),
        json!(spec.background_color.as_deref().unwrap_or("transparent")),
    );
    obj.insert(
        "fillStyle".to_string(),
        json!(spec.fill_style.as_deref().unwrap_or("solid")),
    );
    obj.insert(
        "strokeWidth".to_string(),
        json!(spec
            .stroke_width
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(2.0)),
    );
    obj.insert(
        "strokeStyle".to_string(),
        json!(spec.stroke_style.as_deref().unwrap_or("solid")),
    );
    obj.insert(
        "roughness".to_string(),
        json!(spec
            .roughness
            .filter(|v| v.is_finite() && *v >= 0.0)
            .unwrap_or(1.0)),
    );
    obj.insert(
        "opacity".to_string(),
        json!(spec
            .opacity
            .filter(|v| v.is_finite())
            .unwrap_or(100.0)
            .clamp(0.0, 100.0)),
    );
    obj.insert(
        "groupIds".to_string(),
        json!(spec.group_ids.clone().unwrap_or_default()),
    );
    obj.insert("frameId".to_string(), Value::Null);
    obj.insert(
        "roundness".to_string(),
        spec.roundness.clone().unwrap_or_else(|| match kind {
            ElementKind::Arrow | ElementKind::Line | ElementKind::Diamond => json!({ "type": 2 }),
            _ => Value::Null,
        }),
    );
    obj.insert(
        "seed".to_string(),
        json!(deterministic_seed(id, 0x9e37_79b9)),
    );
    obj.insert("version".to_string(), json!(1));
    obj.insert(
        "versionNonce".to_string(),
        json!(deterministic_seed(id, 0x85eb_ca6b)),
    );
    obj.insert("isDeleted".to_string(), json!(false));
    obj.insert("locked".to_string(), json!(false));
    obj.insert("boundElements".to_string(), Value::Null);
    obj.insert("updated".to_string(), json!(1));
    obj.insert("link".to_string(), Value::Null);

    if kind == ElementKind::Text {
        let text_val = spec.text.as_deref().or(spec.label.as_deref()).unwrap_or("");
        obj.insert("text".to_string(), json!(text_val));
        obj.insert("originalText".to_string(), json!(text_val));
        obj.insert(
            "fontSize".to_string(),
            json!(spec
                .font_size
                .filter(|v| v.is_finite() && *v > 0.0)
                .unwrap_or(20.0)),
        );
        obj.insert(
            "fontFamily".to_string(),
            json!(spec.font_family.unwrap_or(1)),
        );
        obj.insert(
            "textAlign".to_string(),
            json!(spec.text_align.as_deref().unwrap_or("left")),
        );
        obj.insert(
            "verticalAlign".to_string(),
            json!(spec.vertical_align.as_deref().unwrap_or("top")),
        );
        obj.insert(
            "containerId".to_string(),
            spec.container_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .map_or(Value::Null, |s| json!(s)),
        );
        obj.insert("autoResize".to_string(), json!(true));
        obj.insert("lineHeight".to_string(), json!(1.25));
    } else if kind.is_linear() {
        let pts = spec
            .points
            .clone()
            .filter(|p| p.len() >= 2)
            .unwrap_or_else(|| vec![[0.0, 0.0], [width, height]]);
        obj.insert("points".to_string(), json!(pts));
        obj.insert("lastCommittedPoint".to_string(), Value::Null);

        let sb = spec.start_binding.clone().or_else(|| {
            spec.from_id.as_ref().map(|id| BindingSpec {
                element_id: id.clone(),
                focus: Some(0.0),
                gap: Some(1.0),
            })
        });
        let eb = spec.end_binding.clone().or_else(|| {
            spec.to_id.as_ref().map(|id| BindingSpec {
                element_id: id.clone(),
                focus: Some(0.0),
                gap: Some(1.0),
            })
        });

        obj.insert(
            "startBinding".to_string(),
            sb.map_or(Value::Null, |b| {
                json!({
                    "elementId": b.element_id,
                    "focus": b.focus.unwrap_or(0.0),
                    "gap": b.gap.unwrap_or(1.0),
                })
            }),
        );
        obj.insert(
            "endBinding".to_string(),
            eb.map_or(Value::Null, |b| {
                json!({
                    "elementId": b.element_id,
                    "focus": b.focus.unwrap_or(0.0),
                    "gap": b.gap.unwrap_or(1.0),
                })
            }),
        );
        obj.insert(
            "startArrowhead".to_string(),
            spec.start_arrowhead
                .as_deref()
                .map_or(Value::Null, |s| json!(s)),
        );
        let default_end = if kind == ElementKind::Arrow {
            Some("arrow")
        } else {
            None
        };
        obj.insert(
            "endArrowhead".to_string(),
            spec.end_arrowhead
                .as_deref()
                .or(default_end)
                .map_or(Value::Null, |s| json!(s)),
        );
        obj.insert("elbowed".to_string(), json!(false));
    }

    obj
}

fn patch_element_from_spec(
    mut obj: Map<String, Value>,
    spec: &ElementSpec,
    _is_dark: bool,
) -> Result<Map<String, Value>, String> {
    if let Some(kind) = spec.kind {
        obj.insert("type".to_string(), json!(kind.as_str()));
    }
    if let Some(v) = spec.x.filter(|v| v.is_finite()) {
        obj.insert("x".to_string(), json!(v));
    }
    if let Some(v) = spec.y.filter(|v| v.is_finite()) {
        obj.insert("y".to_string(), json!(v));
    }
    if let Some(v) = spec.width.filter(|v| v.is_finite()) {
        obj.insert("width".to_string(), json!(v));
    }
    if let Some(v) = spec.height.filter(|v| v.is_finite()) {
        obj.insert("height".to_string(), json!(v));
    }
    if let Some(v) = spec.angle.filter(|v| v.is_finite()) {
        obj.insert("angle".to_string(), json!(v));
    }
    if let Some(ref s) = spec.stroke_color {
        obj.insert("strokeColor".to_string(), json!(s));
    }
    if let Some(ref s) = spec.background_color {
        obj.insert("backgroundColor".to_string(), json!(s));
    }
    if let Some(ref s) = spec.fill_style {
        obj.insert("fillStyle".to_string(), json!(s));
    }
    if let Some(v) = spec.stroke_width.filter(|v| v.is_finite() && *v > 0.0) {
        obj.insert("strokeWidth".to_string(), json!(v));
    }
    if let Some(ref s) = spec.stroke_style {
        obj.insert("strokeStyle".to_string(), json!(s));
    }
    if let Some(v) = spec.roughness.filter(|v| v.is_finite() && *v >= 0.0) {
        obj.insert("roughness".to_string(), json!(v));
    }
    if let Some(v) = spec.opacity.filter(|v| v.is_finite()) {
        obj.insert("opacity".to_string(), json!(v.clamp(0.0, 100.0)));
    }
    if let Some(ref g) = spec.group_ids {
        obj.insert("groupIds".to_string(), json!(g));
    }
    if let Some(ref r) = spec.roundness {
        obj.insert("roundness".to_string(), r.clone());
    }
    if let Some(ref t) = spec.text {
        obj.insert("text".to_string(), json!(t));
        obj.insert("originalText".to_string(), json!(t));
    }
    if let Some(v) = spec.font_size.filter(|v| v.is_finite() && *v > 0.0) {
        obj.insert("fontSize".to_string(), json!(v));
    }
    if let Some(v) = spec.font_family {
        obj.insert("fontFamily".to_string(), json!(v));
    }
    if let Some(ref s) = spec.text_align {
        obj.insert("textAlign".to_string(), json!(s));
    }
    if let Some(ref s) = spec.vertical_align {
        obj.insert("verticalAlign".to_string(), json!(s));
    }
    if let Some(ref cid) = spec.container_id {
        obj.insert("containerId".to_string(), json!(cid));
    }
    if let Some(ref pts) = spec.points {
        obj.insert("points".to_string(), json!(pts));
    }
    if let Some(ref sb) = spec.start_binding {
        obj.insert(
            "startBinding".to_string(),
            json!({
                "elementId": sb.element_id,
                "focus": sb.focus.unwrap_or(0.0),
                "gap": sb.gap.unwrap_or(1.0),
            }),
        );
    } else if let Some(ref fid) = spec.from_id {
        obj.insert(
            "startBinding".to_string(),
            json!({ "elementId": fid, "focus": 0.0, "gap": 1.0 }),
        );
    }
    if let Some(ref eb) = spec.end_binding {
        obj.insert(
            "endBinding".to_string(),
            json!({
                "elementId": eb.element_id,
                "focus": eb.focus.unwrap_or(0.0),
                "gap": eb.gap.unwrap_or(1.0),
            }),
        );
    } else if let Some(ref tid) = spec.to_id {
        obj.insert(
            "endBinding".to_string(),
            json!({ "elementId": tid, "focus": 0.0, "gap": 1.0 }),
        );
    }
    if let Some(ref s) = spec.start_arrowhead {
        obj.insert("startArrowhead".to_string(), json!(s));
    }
    if let Some(ref s) = spec.end_arrowhead {
        obj.insert("endArrowhead".to_string(), json!(s));
    }
    let next_ver = obj
        .get("version")
        .and_then(Value::as_u64)
        .unwrap_or(1)
        .saturating_add(1);
    obj.insert("version".to_string(), json!(next_ver));
    obj.insert("locked".to_string(), json!(false));
    Ok(obj)
}

#[derive(Debug, Clone, Copy)]
struct RectBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl RectBounds {
    fn center(self) -> (f64, f64) {
        (self.x + self.width / 2.0, self.y + self.height / 2.0)
    }
}

fn element_obj_bounds(obj: &Map<String, Value>) -> Option<RectBounds> {
    let x = obj
        .get("x")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())?;
    let y = obj
        .get("y")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())?;
    let w = obj
        .get("width")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .unwrap_or(0.0)
        .abs();
    let h = obj
        .get("height")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .unwrap_or(0.0)
        .abs();
    Some(RectBounds {
        x,
        y,
        width: w,
        height: h,
    })
}

fn find_element_bounds(elements: &[Value], id: &str) -> Option<RectBounds> {
    elements
        .iter()
        .filter_map(Value::as_object)
        .find(|obj| {
            obj.get("id").and_then(Value::as_str) == Some(id)
                && obj.get("isDeleted").and_then(Value::as_bool) != Some(true)
        })
        .and_then(element_obj_bounds)
}

/// Computes clean edge-boundary start and end coordinates between two boxes.
fn compute_anchor_segment(from: RectBounds, to: RectBounds) -> (f64, f64, f64, f64) {
    let (fx, fy) = from.center();
    let (tx, ty) = to.center();
    let dx = tx - fx;
    let dy = ty - fy;

    if dx.abs() < 1e-6 && dy.abs() < 1e-6 {
        return (
            from.x + from.width,
            fy,
            from.x + from.width + 60.0,
            fy + 20.0,
        );
    }

    let (sx, sy) = rect_boundary_point(from, dx, dy, 4.0);
    let (ex, ey) = rect_boundary_point(to, -dx, -dy, 4.0);
    (sx, sy, ex, ey)
}

fn rect_boundary_point(rect: RectBounds, dx: f64, dy: f64, gap: f64) -> (f64, f64) {
    let (cx, cy) = rect.center();
    let hw = (rect.width / 2.0) + gap;
    let hh = (rect.height / 2.0) + gap;
    if dx.abs() * hh >= dy.abs() * hw {
        let sign = if dx >= 0.0 { 1.0 } else { -1.0 };
        let t = if dx.abs() > 1e-6 { hw / dx.abs() } else { 0.0 };
        (cx + sign * hw, cy + dy * t)
    } else {
        let sign = if dy >= 0.0 { 1.0 } else { -1.0 };
        let t = if dy.abs() > 1e-6 { hh / dy.abs() } else { 0.0 };
        (cx + dx * t, cy + sign * hh)
    }
}

fn estimate_text_dimensions(text: &str, font_size: f64) -> (f64, f64) {
    let lines: Vec<&str> = if text.is_empty() {
        vec![""]
    } else {
        text.split('\n').collect()
    };
    let max_chars = lines
        .iter()
        .map(|l| l.chars().count())
        .max()
        .unwrap_or(1)
        .max(1);
    let w = (max_chars as f64) * font_size * 0.62 + 8.0;
    let h = (lines.len() as f64) * font_size * 1.25;
    (w.max(20.0), h.max(font_size * 1.25))
}

fn allocate_unique_id(base: &str, used: &mut HashSet<String>) -> String {
    let clean = if base.trim().is_empty() {
        "el"
    } else {
        base.trim()
    };
    if used.insert(clean.to_string()) {
        return clean.to_string();
    }
    let mut n = 2usize;
    loop {
        let candidate = format!("{clean}-{n}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        n += 1;
    }
}

fn allocate_next_id(prefix: &str, used: &mut HashSet<String>) -> String {
    let mut n = 1usize;
    loop {
        let candidate = format!("{prefix}-{n}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        n += 1;
    }
}

fn finite_or(val: Option<&Value>, default: f64) -> f64 {
    val.and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .unwrap_or(default)
}

fn positive_finite_or(val: Option<&Value>, default: f64) -> f64 {
    val.and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(default)
}

fn finite_non_neg_or(val: Option<&Value>, default: f64) -> f64 {
    val.and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(default)
}

fn ensure_string_field(obj: &mut Map<String, Value>, key: &str, default: &str) {
    let valid = obj
        .get(key)
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty());
    if !valid {
        obj.insert(key.to_string(), json!(default));
    }
}

fn extract_string_list(val: Option<&Value>) -> Vec<String> {
    let Some(arr) = val.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for item in arr {
        if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
            if seen.insert(s.to_string()) {
                out.push(s.to_string());
            }
        }
    }
    out
}

fn deterministic_seed(id: &str, salt: u64) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325 ^ salt;
    for b in id.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    (hash % 2_000_000_000) + 1
}

// ============================================================================
// Pure-Rust Mermaid-to-Excalidraw Converter
// ============================================================================

#[derive(Debug, Clone, Default)]
pub struct MermaidConversionOptions {
    pub source: Option<String>,
    pub theme: Option<String>,
    pub font_size: Option<f64>,
    pub vertical_spacing: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct MermaidDiagramStats {
    pub diagram_type: String,
    pub block_count: usize,
    pub node_count: usize,
    pub edge_count: usize,
    pub subgraph_count: usize,
    pub participant_count: usize,
    pub message_count: usize,
}

#[derive(Debug, Clone)]
pub struct MermaidConversionOutput {
    pub scene: ExcalidrawScene,
    pub stats: MermaidDiagramStats,
}

/// Extracts Mermaid diagram blocks from either raw Mermaid source or Markdown fenced blocks.
pub fn extract_mermaid_blocks(content: &str) -> Vec<String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let mut blocks = Vec::new();
    let mut in_block = false;
    let mut fence_char = '`';
    let mut fence_len = 0usize;
    let mut current: Vec<&str> = Vec::new();

    for line in content.lines() {
        let line_trim = line.trim_start();
        if !in_block {
            if let Some((ch, len)) = parse_mermaid_fence_open(line_trim) {
                in_block = true;
                fence_char = ch;
                fence_len = len;
                current.clear();
            }
        } else if is_fence_close(line_trim, fence_char, fence_len) {
            let block = current.join("\n").trim().to_string();
            if !block.is_empty() {
                blocks.push(block);
            }
            in_block = false;
            current.clear();
        } else {
            current.push(line);
        }
    }

    if in_block && !current.is_empty() {
        let block = current.join("\n").trim().to_string();
        if !block.is_empty() {
            blocks.push(block);
        }
    }

    if blocks.is_empty() {
        blocks.push(trimmed.to_string());
    }
    blocks
}

fn parse_mermaid_fence_open(line_trim: &str) -> Option<(char, usize)> {
    let ch = line_trim.chars().next()?;
    if ch != '`' && ch != '~' {
        return None;
    }
    let len = line_trim.chars().take_while(|&c| c == ch).count();
    if len < 3 {
        return None;
    }
    let rest = line_trim[len..].trim_start();
    let rest_lower = rest.to_ascii_lowercase();
    if rest_lower == "mermaid"
        || rest_lower
            .strip_prefix("mermaid")
            .is_some_and(|tail| tail.starts_with(char::is_whitespace))
    {
        Some((ch, len))
    } else {
        None
    }
}

fn is_fence_close(line_trim: &str, ch: char, min_len: usize) -> bool {
    let len = line_trim.chars().take_while(|&c| c == ch).count();
    len >= min_len && line_trim[len..].trim().is_empty()
}

/// Converts Mermaid source (`flowchart`/`graph TD|TB|LR|RL|BT` or `sequenceDiagram`)
/// into a normalized, validated Excalidraw v2 scene.
pub fn convert_mermaid_to_excalidraw(
    raw_source: &str,
    opts: &MermaidConversionOptions,
) -> Result<MermaidConversionOutput, String> {
    let blocks = extract_mermaid_blocks(raw_source);
    if blocks.is_empty() {
        return Err("Mermaid source is empty".to_string());
    }

    let is_dark = opts
        .theme
        .as_deref()
        .is_some_and(|t| t.eq_ignore_ascii_case("dark"));
    let font_size = opts
        .font_size
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(16.0);
    let vertical_spacing = opts
        .vertical_spacing
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(120.0);

    let mut scene = ExcalidrawScene::new(opts.source.as_deref(), opts.theme.as_deref(), None);
    let mut stats = MermaidDiagramStats::default();
    let mut diagram_types = Vec::new();
    let mut current_y_offset = 40.0;

    for (block_idx, block_src) in blocks.iter().enumerate() {
        let clean = prepare_mermaid_source(block_src).map_err(|e| e.to_string())?;
        let prefix = format!("mmd-{}", block_idx + 1);

        let (block_elements, block_kind, block_stats) =
            convert_single_mermaid_block(&clean, &prefix, font_size, is_dark)?;

        let normalized_block = normalize_elements(block_elements);
        if scene.elements.len() + normalized_block.len() > MAX_EXCALIDRAW_ELEMENTS {
            return Err(format!(
                "Converted Mermaid diagrams exceed maximum Excalidraw element limit ({MAX_EXCALIDRAW_ELEMENTS})"
            ));
        }
        if !normalized_block.is_empty() {
            let mut min_y = f64::INFINITY;
            let mut max_y = f64::NEG_INFINITY;
            for el in &normalized_block {
                if let Some(b) = el.as_object().and_then(element_obj_bounds) {
                    min_y = min_y.min(b.y);
                    max_y = max_y.max(b.y + b.height);
                }
            }
            let shift_y = if min_y.is_finite() {
                current_y_offset - min_y
            } else {
                0.0
            };
            let diagram_h = if min_y.is_finite() && max_y.is_finite() {
                (max_y - min_y).max(0.0)
            } else {
                0.0
            };

            for mut el in normalized_block {
                if shift_y != 0.0 {
                    if let Some(obj) = el.as_object_mut() {
                        let y = finite_or(obj.get("y"), 0.0);
                        obj.insert("y".to_string(), json!(y + shift_y));
                    }
                }
                scene.elements.push(el);
            }
            current_y_offset += diagram_h + vertical_spacing;
        }

        diagram_types.push(block_kind);
        stats.block_count += 1;
        stats.node_count += block_stats.node_count;
        stats.edge_count += block_stats.edge_count;
        stats.subgraph_count += block_stats.subgraph_count;
        stats.participant_count += block_stats.participant_count;
        stats.message_count += block_stats.message_count;
    }

    stats.diagram_type = match diagram_types.as_slice() {
        [] => "empty".to_string(),
        [single] => single.to_string(),
        many => {
            let first = many[0];
            if many.iter().all(|&t| t == first) {
                first.to_string()
            } else {
                "multi".to_string()
            }
        }
    };

    scene.normalize();
    Ok(MermaidConversionOutput { scene, stats })
}

fn convert_single_mermaid_block(
    clean_source: &str,
    id_prefix: &str,
    font_size: f64,
    is_dark: bool,
) -> Result<(Vec<Value>, &'static str, MermaidDiagramStats), String> {
    let first_line = clean_source
        .lines()
        .flat_map(split_statements_outside_quotes)
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("%%"))
        .ok_or_else(|| "Mermaid diagram contains no statements".to_string())?;

    let first_lower = first_line.to_ascii_lowercase();
    let first_word = first_lower.split_whitespace().next().unwrap_or("");

    if first_word == "flowchart" || first_word == "graph" {
        let diagram = parse_flowchart(clean_source)?;
        let stats = MermaidDiagramStats {
            diagram_type: "flowchart".to_string(),
            block_count: 1,
            node_count: diagram.nodes.len(),
            edge_count: diagram.edges.len(),
            subgraph_count: diagram.subgraphs.len(),
            ..Default::default()
        };
        let elements = layout_flowchart(&diagram, id_prefix, font_size, is_dark);
        Ok((elements, "flowchart", stats))
    } else if first_word == "sequencediagram" {
        let diagram = parse_sequence_diagram(clean_source)?;
        let stats = MermaidDiagramStats {
            diagram_type: "sequence".to_string(),
            block_count: 1,
            participant_count: diagram.participants.len(),
            message_count: diagram.items.len(),
            ..Default::default()
        };
        let elements = layout_sequence_diagram(&diagram, id_prefix, font_size, is_dark);
        Ok((elements, "sequence", stats))
    } else {
        Err(format!(
            "Unsupported Mermaid diagram type '{first_line}'; supported: flowchart/graph (TD|TB|LR|RL|BT) and sequenceDiagram"
        ))
    }
}

// ----------------------------------------------------------------------------
// Flowchart Parser & Layout
// ----------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FlowDirection {
    Td,
    Bt,
    Lr,
    Rl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NodeShape {
    Rectangle,
    RoundedRect,
    Ellipse,
    Diamond,
}

#[derive(Debug, Clone)]
struct FlowNode {
    label: String,
    shape: NodeShape,
    subgraph_idx: Option<usize>,
    order: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EdgeStyle {
    Solid,
    Dashed,
    Thick,
}

#[derive(Debug, Clone)]
struct FlowEdge {
    from: String,
    to: String,
    label: Option<String>,
    style: EdgeStyle,
    start_arrow: bool,
    end_arrow: bool,
}

#[derive(Debug, Clone)]
struct FlowSubgraph {
    title: String,
    parent: Option<usize>,
    nodes: Vec<String>,
}

struct FlowchartDiagram {
    direction: FlowDirection,
    nodes: Vec<FlowNode>,
    node_index: HashMap<String, usize>,
    edges: Vec<FlowEdge>,
    subgraphs: Vec<FlowSubgraph>,
}

impl FlowchartDiagram {
    fn ensure_node(
        &mut self,
        id: &str,
        label: Option<&str>,
        shape: Option<NodeShape>,
        current_subgraph: Option<usize>,
    ) -> Result<String, String> {
        let clean_id = id.trim().to_string();
        if let Some(&idx) = self.node_index.get(&clean_id) {
            let node = &mut self.nodes[idx];
            if let Some(lbl) = label {
                node.label = clean_mermaid_label(lbl);
            }
            if let Some(sh) = shape {
                node.shape = sh;
            }
            if node.subgraph_idx.is_none() {
                if let Some(sg) = current_subgraph {
                    node.subgraph_idx = Some(sg);
                    self.subgraphs[sg].nodes.push(clean_id.clone());
                }
            }
            return Ok(clean_id);
        }

        if self.nodes.len() >= MAX_MERMAID_NODES {
            return Err(format!(
                "Flowchart exceeds maximum node limit ({MAX_MERMAID_NODES})"
            ));
        }

        let idx = self.nodes.len();
        let resolved_label = label
            .map(clean_mermaid_label)
            .unwrap_or_else(|| clean_id.clone());
        self.nodes.push(FlowNode {
            label: resolved_label,
            shape: shape.unwrap_or(NodeShape::Rectangle),
            subgraph_idx: current_subgraph,
            order: idx,
        });
        self.node_index.insert(clean_id.clone(), idx);
        if let Some(sg) = current_subgraph {
            self.subgraphs[sg].nodes.push(clean_id.clone());
        }
        Ok(clean_id)
    }
}

fn parse_flowchart(source: &str) -> Result<FlowchartDiagram, String> {
    let mut stmts = source
        .lines()
        .flat_map(split_statements_outside_quotes)
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("%%"));

    let header = stmts
        .next()
        .ok_or_else(|| "Missing flowchart header".to_string())?;
    let mut parts = header.split_whitespace();
    let _kw = parts.next();
    let dir = match parts.next().map(str::to_ascii_uppercase).as_deref() {
        Some("LR") => FlowDirection::Lr,
        Some("RL") => FlowDirection::Rl,
        Some("BT") => FlowDirection::Bt,
        Some("TD" | "TB") | None => FlowDirection::Td,
        Some(other) => {
            return Err(format!(
                "Unsupported flowchart direction '{other}'; expected TD, TB, LR, RL, or BT"
            ))
        }
    };

    let mut diagram = FlowchartDiagram {
        direction: dir,
        nodes: Vec::new(),
        node_index: HashMap::new(),
        edges: Vec::new(),
        subgraphs: Vec::new(),
    };
    let mut sg_stack: Vec<usize> = Vec::new();

    for s in stmts {
        let lower = s.to_ascii_lowercase();

        if lower == "end" {
            sg_stack.pop();
            continue;
        }

        if lower == "subgraph"
            || lower
                .strip_prefix("subgraph")
                .is_some_and(|r| r.starts_with(char::is_whitespace))
        {
            if diagram.subgraphs.len() >= MAX_MERMAID_SUBGRAPHS {
                return Err(format!(
                    "Flowchart exceeds maximum subgraph limit ({MAX_MERMAID_SUBGRAPHS})"
                ));
            }
            if sg_stack.len() >= MAX_MERMAID_SUBGRAPH_DEPTH {
                return Err(format!(
                    "Flowchart subgraph nesting exceeds maximum depth ({MAX_MERMAID_SUBGRAPH_DEPTH})"
                ));
            }
            let rest = s["subgraph".len()..].trim();
            let (_sg_id, sg_title) = parse_subgraph_header(rest, diagram.subgraphs.len());
            let sg_idx = diagram.subgraphs.len();
            diagram.subgraphs.push(FlowSubgraph {
                title: sg_title,
                parent: sg_stack.last().copied(),
                nodes: Vec::new(),
            });
            sg_stack.push(sg_idx);
            continue;
        }

        // Skip non-structural directives cleanly.
        if starts_with_keyword(&lower, "classdef")
            || starts_with_keyword(&lower, "class")
            || starts_with_keyword(&lower, "style")
            || starts_with_keyword(&lower, "linkstyle")
            || starts_with_keyword(&lower, "click")
            || starts_with_keyword(&lower, "direction")
            || starts_with_keyword(&lower, "acctitle")
            || starts_with_keyword(&lower, "accdescr")
        {
            continue;
        }

        let cur_sg = sg_stack.last().copied();
        parse_flowchart_statement(s, &mut diagram, cur_sg)?;
    }

    if diagram.nodes.is_empty() {
        return Err("Flowchart contains no nodes".to_string());
    }
    Ok(diagram)
}

fn starts_with_keyword(lower: &str, kw: &str) -> bool {
    lower == kw
        || lower
            .strip_prefix(kw)
            .is_some_and(|r| r.starts_with(char::is_whitespace))
}

fn parse_subgraph_header(rest: &str, index: usize) -> (String, String) {
    if rest.is_empty() {
        let name = format!("subgraph_{}", index + 1);
        return (name.clone(), name);
    }
    // `id [Title]` or `id["Title"]`
    if let Some(bracket_pos) = find_char_outside_quotes(rest, '[') {
        let id_part = rest[..bracket_pos].trim();
        let tail = rest[bracket_pos..].trim();
        if tail.starts_with('[') && tail.ends_with(']') && tail.len() >= 2 {
            let title = clean_mermaid_label(&tail[1..tail.len() - 1]);
            let id = if id_part.is_empty() {
                format!("subgraph_{}", index + 1)
            } else {
                id_part.to_string()
            };
            return (id, title);
        }
    }
    let clean = clean_mermaid_label(rest);
    (clean.clone(), clean)
}

fn parse_flowchart_statement(
    stmt: &str,
    diagram: &mut FlowchartDiagram,
    current_sg: Option<usize>,
) -> Result<(), String> {
    let mut rest = stmt.trim();
    let mut prev_group = parse_node_group(&mut rest, diagram, current_sg)?;
    if prev_group.is_empty() {
        return Ok(());
    }

    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            break;
        }
        let Some((edge_style, start_arrow, end_arrow, inline_label, consumed)) =
            parse_edge_operator(rest)
        else {
            break;
        };
        rest = rest[consumed..].trim_start();

        let mut label = inline_label;
        if label.is_none() && rest.starts_with('|') {
            if let Some((pipe_label, pipe_consumed)) = parse_pipe_label(rest) {
                label = Some(pipe_label);
                rest = rest[pipe_consumed..].trim_start();
            }
        }

        let next_group = parse_node_group(&mut rest, diagram, current_sg)?;
        if next_group.is_empty() {
            return Err(format!("Expected target node after edge in '{stmt}'"));
        }

        for from_id in &prev_group {
            for to_id in &next_group {
                if diagram.edges.len() >= MAX_MERMAID_EDGES {
                    return Err(format!(
                        "Flowchart exceeds maximum edge limit ({MAX_MERMAID_EDGES})"
                    ));
                }
                diagram.edges.push(FlowEdge {
                    from: from_id.clone(),
                    to: to_id.clone(),
                    label: label.clone(),
                    style: edge_style,
                    start_arrow,
                    end_arrow,
                });
            }
        }
        prev_group = next_group;
    }

    Ok(())
}

/// Parses `A[x] & B(y)` returning registered node IDs and advancing `rest`.
fn parse_node_group(
    rest: &mut &str,
    diagram: &mut FlowchartDiagram,
    current_sg: Option<usize>,
) -> Result<Vec<String>, String> {
    let mut ids = Vec::new();
    loop {
        *rest = rest.trim_start();
        let Some((id, label, shape, consumed)) = parse_single_node(rest) else {
            break;
        };
        *rest = &rest[consumed..];
        let registered = diagram.ensure_node(&id, label.as_deref(), shape, current_sg)?;
        ids.push(registered);

        let trimmed = rest.trim_start();
        if let Some(after_amp) = trimmed.strip_prefix('&') {
            *rest = after_amp;
        } else {
            break;
        }
    }
    Ok(ids)
}

fn parse_single_node(input: &str) -> Option<(String, Option<String>, Option<NodeShape>, usize)> {
    let bytes = input.as_bytes();
    let mut idx = 0usize;
    while idx < bytes.len() {
        let b = bytes[idx];
        if b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.') {
            // Stop before `-` if it starts an edge operator (`--`, `-.`, `->`).
            if b == b'-' && idx + 1 < bytes.len() && matches!(bytes[idx + 1], b'-' | b'.' | b'>') {
                break;
            }
            idx += 1;
        } else {
            break;
        }
    }
    if idx == 0 {
        return None;
    }
    let id = input[..idx].to_string();
    let after = &input[idx..];
    let trimmed_ws = after.len() - after.trim_start().len();
    let shape_start = &after[trimmed_ws..];

    // Check shape delimiters (longest opening sequence first!).
    let delimiters: &[(&str, &str, NodeShape)] = &[
        ("(((", ")))", NodeShape::Ellipse),
        ("((", "))", NodeShape::Ellipse),
        ("([", "])", NodeShape::RoundedRect),
        ("{{", "}}", NodeShape::Diamond),
        ("[[", "]]", NodeShape::Rectangle),
        ("[(", ")]", NodeShape::Rectangle),
        ("[/", "/]", NodeShape::Rectangle),
        ("[\\", "\\]", NodeShape::Rectangle),
        ("[", "]", NodeShape::Rectangle),
        ("(", ")", NodeShape::RoundedRect),
        ("{", "}", NodeShape::Diamond),
    ];

    for &(open, close, shape) in delimiters {
        if let Some(inner_start) = shape_start.strip_prefix(open) {
            if let Some(close_pos) = find_closing_delim_outside_quotes(inner_start, close) {
                let raw_label = &inner_start[..close_pos];
                let consumed = idx + trimmed_ws + open.len() + close_pos + close.len();
                return Some((id, Some(raw_label.to_string()), Some(shape), consumed));
            }
        }
    }

    Some((id, None, None, idx))
}

fn parse_edge_operator(input: &str) -> Option<(EdgeStyle, bool, bool, Option<String>, usize)> {
    // 1. Direct operators (longest match first)
    let direct: &[(&str, EdgeStyle, bool, bool)] = &[
        ("<-.->", EdgeStyle::Dashed, true, true),
        ("<-->", EdgeStyle::Solid, true, true),
        ("<==>", EdgeStyle::Thick, true, true),
        ("-.->", EdgeStyle::Dashed, false, true),
        ("-..->", EdgeStyle::Dashed, false, true),
        ("-.-", EdgeStyle::Dashed, false, false),
        ("--->", EdgeStyle::Solid, false, true),
        ("-->", EdgeStyle::Solid, false, true),
        ("---", EdgeStyle::Solid, false, false),
        ("===>", EdgeStyle::Thick, false, true),
        ("==>", EdgeStyle::Thick, false, true),
        ("===", EdgeStyle::Thick, false, false),
    ];

    for &(op, style, start_a, end_a) in direct {
        if input.starts_with(op) {
            return Some((style, start_a, end_a, None, op.len()));
        }
    }

    // 2. Inline label operators: `-- text -->`, `-- text ---`, `-. text .->`, `== text ==>`
    let inline_patterns: &[(&str, &str, EdgeStyle, bool)] = &[
        ("--", "-->", EdgeStyle::Solid, true),
        ("--", "---", EdgeStyle::Solid, false),
        ("-.", ".->", EdgeStyle::Dashed, true),
        ("-.", ".-", EdgeStyle::Dashed, false),
        ("==", "==>", EdgeStyle::Thick, true),
        ("==", "===", EdgeStyle::Thick, false),
    ];

    for &(open, close, style, end_a) in inline_patterns {
        if let Some(after_open) = input.strip_prefix(open) {
            // Avoid matching `-->` as `--` + `>`
            if after_open.starts_with('>') || after_open.starts_with('-') {
                continue;
            }
            if let Some(close_pos) = after_open.find(close) {
                let text = after_open[..close_pos].trim();
                if !text.is_empty() && !text.contains('\n') {
                    let consumed = open.len() + close_pos + close.len();
                    return Some((
                        style,
                        false,
                        end_a,
                        Some(clean_mermaid_label(text)),
                        consumed,
                    ));
                }
            }
        }
    }

    None
}

fn parse_pipe_label(input: &str) -> Option<(String, usize)> {
    let after = input.strip_prefix('|')?;
    let end = find_char_outside_quotes(after, '|')?;
    let raw = &after[..end];
    Some((clean_mermaid_label(raw), 1 + end + 1))
}

fn find_char_outside_quotes(s: &str, target: char) -> Option<usize> {
    let mut in_quotes = false;
    let mut prev_escape = false;
    for (idx, ch) in s.char_indices() {
        if prev_escape {
            prev_escape = false;
            continue;
        }
        if ch == '\\' {
            prev_escape = true;
            continue;
        }
        if ch == '"' {
            in_quotes = !in_quotes;
            continue;
        }
        if !in_quotes && ch == target {
            return Some(idx);
        }
    }
    None
}

fn find_closing_delim_outside_quotes(s: &str, close: &str) -> Option<usize> {
    let mut in_quotes = false;
    let mut prev_escape = false;
    for (idx, ch) in s.char_indices() {
        if prev_escape {
            prev_escape = false;
            continue;
        }
        if ch == '\\' {
            prev_escape = true;
            continue;
        }
        if ch == '"' {
            in_quotes = !in_quotes;
            continue;
        }
        if !in_quotes && s[idx..].starts_with(close) {
            return Some(idx);
        }
    }
    None
}

fn split_statements_outside_quotes(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut in_quotes = false;
    let mut square_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    let mut start = 0usize;
    for (idx, ch) in line.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            '[' if !in_quotes => square_depth += 1,
            ']' if !in_quotes => square_depth = square_depth.saturating_sub(1),
            '(' if !in_quotes => paren_depth += 1,
            ')' if !in_quotes => paren_depth = paren_depth.saturating_sub(1),
            '{' if !in_quotes => brace_depth += 1,
            '}' if !in_quotes => brace_depth = brace_depth.saturating_sub(1),
            ';' if !in_quotes && square_depth == 0 && paren_depth == 0 && brace_depth == 0 => {
                out.push(&line[start..idx]);
                start = idx + 1;
            }
            _ => {}
        }
    }
    out.push(&line[start..]);
    out
}

fn clean_mermaid_label(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        s = s[1..s.len() - 1].to_string();
    }
    s.replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("<br>", "\n")
        .replace("#quot;", "\"")
        .replace("&quot;", "\"")
        .trim()
        .to_string()
}

fn layout_flowchart(
    diagram: &FlowchartDiagram,
    id_prefix: &str,
    font_size: f64,
    is_dark: bool,
) -> Vec<Value> {
    let n = diagram.nodes.len();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut preds: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut in_deg = vec![0usize; n];

    for edge in &diagram.edges {
        if let (Some(&u), Some(&v)) = (
            diagram.node_index.get(&edge.from),
            diagram.node_index.get(&edge.to),
        ) {
            if u != v {
                adj[u].push(v);
                preds[v].push(u);
                in_deg[v] += 1;
            }
        }
    }

    // Cycle-safe rank assignment via Kahn + back-edge fallback.
    let mut ranks = vec![0usize; n];
    let mut rem_in = in_deg.clone();
    let mut queue: Vec<usize> = (0..n).filter(|&i| rem_in[i] == 0).collect();
    if queue.is_empty() && n > 0 {
        queue.push(0);
    }
    let mut visited = vec![false; n];
    let mut head = 0usize;

    while visited.iter().any(|&v| !v) {
        if head >= queue.len() {
            if let Some(next_unvisited) = (0..n).find(|&i| !visited[i]) {
                queue.push(next_unvisited);
            } else {
                break;
            }
        }
        let u = queue[head];
        head += 1;
        if visited[u] {
            continue;
        }
        visited[u] = true;
        for &v in &adj[u] {
            if !visited[v] {
                ranks[v] = ranks[v].max(ranks[u] + 1);
                rem_in[v] = rem_in[v].saturating_sub(1);
                if rem_in[v] == 0 {
                    queue.push(v);
                }
            }
        }
    }

    let max_rank = ranks.iter().copied().max().unwrap_or(0);
    let mut layers: Vec<Vec<usize>> = vec![Vec::new(); max_rank + 1];
    for (idx, &r) in ranks.iter().enumerate() {
        layers[r].push(idx);
    }

    // Order within each layer: group by subgraph, then predecessor barycenter, then declaration order.
    let mut pos_in_layer = vec![0usize; n];
    for (r, layer) in layers.iter_mut().enumerate() {
        if r == 0 {
            layer.sort_by_key(|&i| (diagram.nodes[i].subgraph_idx, diagram.nodes[i].order));
        } else {
            layer.sort_by(|&a, &b| {
                let sa = diagram.nodes[a].subgraph_idx;
                let sb = diagram.nodes[b].subgraph_idx;
                let ba = barycenter(&preds[a], &ranks, r, &pos_in_layer, diagram.nodes[a].order);
                let bb = barycenter(&preds[b], &ranks, r, &pos_in_layer, diagram.nodes[b].order);
                sa.cmp(&sb)
                    .then_with(|| ba.partial_cmp(&bb).unwrap_or(std::cmp::Ordering::Equal))
                    .then_with(|| diagram.nodes[a].order.cmp(&diagram.nodes[b].order))
            });
        }
        for (pos, &node_idx) in layer.iter().enumerate() {
            pos_in_layer[node_idx] = pos;
        }
    }

    // Compute dimensions for each node.
    let node_dims: Vec<(f64, f64)> = diagram
        .nodes
        .iter()
        .map(|node| {
            let (tw, th) = estimate_text_dimensions(&node.label, font_size);
            match node.shape {
                NodeShape::Diamond => ((tw * 1.45 + 56.0).max(130.0), (th * 1.55 + 48.0).max(80.0)),
                NodeShape::Ellipse => ((tw * 1.25 + 48.0).max(100.0), (th * 1.25 + 40.0).max(70.0)),
                NodeShape::Rectangle | NodeShape::RoundedRect => {
                    ((tw + 48.0).max(120.0), (th + 32.0).max(56.0))
                }
            }
        })
        .collect();

    let is_horizontal = matches!(diagram.direction, FlowDirection::Lr | FlowDirection::Rl);
    let rank_gap = 90.0;
    let sibling_gap = 56.0;

    // Cross-axis span of each layer to center all layers cleanly.
    let layer_cross_spans: Vec<f64> = layers
        .iter()
        .map(|layer| {
            if layer.is_empty() {
                return 0.0;
            }
            let sum: f64 = layer
                .iter()
                .map(|&i| {
                    if is_horizontal {
                        node_dims[i].1
                    } else {
                        node_dims[i].0
                    }
                })
                .sum();
            sum + sibling_gap * ((layer.len().saturating_sub(1)) as f64)
        })
        .collect();
    let max_cross = layer_cross_spans.iter().copied().fold(0.0_f64, f64::max);

    let layer_main_sizes: Vec<f64> = layers
        .iter()
        .map(|layer| {
            layer
                .iter()
                .map(|&i| {
                    if is_horizontal {
                        node_dims[i].0
                    } else {
                        node_dims[i].1
                    }
                })
                .fold(0.0_f64, f64::max)
        })
        .collect();

    let mut positions = vec![(0.0_f64, 0.0_f64); n];
    let mut main_cursor = 40.0;

    let rank_iter: Vec<usize> = match diagram.direction {
        FlowDirection::Bt | FlowDirection::Rl => (0..=max_rank).rev().collect(),
        FlowDirection::Td | FlowDirection::Lr => (0..=max_rank).collect(),
    };

    for r in rank_iter {
        let layer = &layers[r];
        let layer_main = layer_main_sizes[r];
        let mut cross_cursor = 40.0 + (max_cross - layer_cross_spans[r]) / 2.0;

        for &idx in layer {
            let (w, h) = node_dims[idx];
            if is_horizontal {
                let x = main_cursor + (layer_main - w) / 2.0;
                let y = cross_cursor;
                positions[idx] = (x, y);
                cross_cursor += h + sibling_gap;
            } else {
                let x = cross_cursor;
                let y = main_cursor + (layer_main - h) / 2.0;
                positions[idx] = (x, y);
                cross_cursor += w + sibling_gap;
            }
        }
        main_cursor += layer_main + rank_gap;
    }

    let mut elements: Vec<Value> = Vec::new();
    let node_excalidraw_ids: Vec<String> = (0..n)
        .map(|idx| format!("{id_prefix}-node-{}", idx + 1))
        .collect();

    // 1. Subgraph background containers (drawn behind nodes).
    let sg_depths = compute_subgraph_depths(diagram);
    for (sg_idx, sg) in diagram.subgraphs.iter().enumerate() {
        let member_indices = collect_subgraph_member_indices(diagram, sg_idx);
        if member_indices.is_empty() {
            continue;
        }
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        for &m_idx in &member_indices {
            let (x, y) = positions[m_idx];
            let (w, h) = node_dims[m_idx];
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x + w);
            max_y = max_y.max(y + h);
        }
        let depth_pad = (sg_depths[sg_idx] as f64) * 14.0;
        let pad_x = 32.0 + depth_pad;
        let pad_top = 48.0 + depth_pad;
        let pad_bot = 28.0 + depth_pad;

        let sg_eid = format!("{id_prefix}-subgraph-{}", sg_idx + 1);
        let title_eid = format!("{sg_eid}-title");
        let box_x = min_x - pad_x;
        let box_y = min_y - pad_top;
        let box_w = (max_x - min_x) + pad_x * 2.0;
        let box_h = (max_y - min_y) + pad_top + pad_bot;

        let sg_bg = if is_dark { "#27272a" } else { "#f8fafc" };
        let sg_stroke = if is_dark { "#71717a" } else { "#94a3b8" };
        let sg_spec = ElementSpec {
            x: Some(box_x),
            y: Some(box_y),
            width: Some(box_w),
            height: Some(box_h),
            stroke_color: Some(sg_stroke.to_string()),
            background_color: Some(sg_bg.to_string()),
            fill_style: Some("solid".to_string()),
            stroke_style: Some("dashed".to_string()),
            stroke_width: Some(1.5),
            roundness: Some(json!({ "type": 3 })),
            ..Default::default()
        };
        elements.push(Value::Object(build_element_object(
            &sg_eid,
            ElementKind::Rectangle,
            &sg_spec,
            is_dark,
        )));

        let (tw, th) = estimate_text_dimensions(&sg.title, font_size * 0.9);
        let title_spec = ElementSpec {
            x: Some(box_x + 14.0),
            y: Some(box_y + 10.0),
            width: Some(tw),
            height: Some(th),
            text: Some(sg.title.clone()),
            font_size: Some(font_size * 0.9),
            font_family: Some(1),
            stroke_color: Some(
                if is_dark {
                    DEFAULT_TEXT_DARK
                } else {
                    DEFAULT_STROKE_LIGHT
                }
                .to_string(),
            ),
            ..Default::default()
        };
        elements.push(Value::Object(build_element_object(
            &title_eid,
            ElementKind::Text,
            &title_spec,
            is_dark,
        )));
    }

    // 2. Node shapes + bound centered text labels.
    let node_bg = if is_dark { "#1e293b" } else { "#eef2ff" };
    let node_stroke = if is_dark { "#818cf8" } else { "#4f46e5" };
    for (idx, node) in diagram.nodes.iter().enumerate() {
        let eid = &node_excalidraw_ids[idx];
        let (x, y) = positions[idx];
        let (w, h) = node_dims[idx];

        let (kind, roundness) = match node.shape {
            NodeShape::Rectangle => (ElementKind::Rectangle, Value::Null),
            NodeShape::RoundedRect => (ElementKind::Rectangle, json!({ "type": 3 })),
            NodeShape::Ellipse => (ElementKind::Ellipse, Value::Null),
            NodeShape::Diamond => (ElementKind::Diamond, json!({ "type": 2 })),
        };

        let shape_spec = ElementSpec {
            x: Some(x),
            y: Some(y),
            width: Some(w),
            height: Some(h),
            stroke_color: Some(node_stroke.to_string()),
            background_color: Some(node_bg.to_string()),
            fill_style: Some("solid".to_string()),
            roundness: Some(roundness),
            ..Default::default()
        };
        elements.push(Value::Object(build_element_object(
            eid,
            kind,
            &shape_spec,
            is_dark,
        )));

        let text_eid = format!("{eid}-text");
        let (tw, th) = estimate_text_dimensions(&node.label, font_size);
        let text_spec = ElementSpec {
            x: Some(x + (w - tw) / 2.0),
            y: Some(y + (h - th) / 2.0),
            width: Some(tw),
            height: Some(th),
            text: Some(node.label.clone()),
            container_id: Some(eid.clone()),
            font_size: Some(font_size),
            font_family: Some(1),
            text_align: Some("center".to_string()),
            vertical_align: Some("middle".to_string()),
            ..Default::default()
        };
        elements.push(Value::Object(build_element_object(
            &text_eid,
            ElementKind::Text,
            &text_spec,
            is_dark,
        )));
    }

    // 3. Edges (2-point bound arrows + optional bound labels).
    for (edge_idx, edge) in diagram.edges.iter().enumerate() {
        let (Some(&u), Some(&v)) = (
            diagram.node_index.get(&edge.from),
            diagram.node_index.get(&edge.to),
        ) else {
            continue;
        };
        let from_eid = &node_excalidraw_ids[u];
        let to_eid = &node_excalidraw_ids[v];
        let from_rect = RectBounds {
            x: positions[u].0,
            y: positions[u].1,
            width: node_dims[u].0,
            height: node_dims[u].1,
        };
        let to_rect = RectBounds {
            x: positions[v].0,
            y: positions[v].1,
            width: node_dims[v].0,
            height: node_dims[v].1,
        };
        let (sx, sy, ex, ey) = compute_anchor_segment(from_rect, to_rect);
        let dx = ex - sx;
        let dy = ey - sy;

        let arrow_eid = format!("{id_prefix}-edge-{}", edge_idx + 1);
        let (stroke_style, stroke_width) = match edge.style {
            EdgeStyle::Solid => ("solid", 2.0),
            EdgeStyle::Dashed => ("dashed", 2.0),
            EdgeStyle::Thick => ("solid", 4.0),
        };

        let arrow_spec = ElementSpec {
            x: Some(sx),
            y: Some(sy),
            width: Some(dx.abs()),
            height: Some(dy.abs()),
            points: Some(vec![[0.0, 0.0], [dx, dy]]),
            start_binding: Some(BindingSpec {
                element_id: from_eid.clone(),
                focus: Some(0.0),
                gap: Some(4.0),
            }),
            end_binding: Some(BindingSpec {
                element_id: to_eid.clone(),
                focus: Some(0.0),
                gap: Some(4.0),
            }),
            stroke_style: Some(stroke_style.to_string()),
            stroke_width: Some(stroke_width),
            start_arrowhead: if edge.start_arrow {
                Some("arrow".to_string())
            } else {
                None
            },
            end_arrowhead: if edge.end_arrow {
                Some("arrow".to_string())
            } else {
                None
            },
            ..Default::default()
        };
        let mut arrow_obj =
            build_element_object(&arrow_eid, ElementKind::Arrow, &arrow_spec, is_dark);
        if !edge.end_arrow {
            arrow_obj.insert("endArrowhead".to_string(), Value::Null);
        }
        elements.push(Value::Object(arrow_obj));

        if let Some(ref lbl) = edge.label {
            if !lbl.is_empty() {
                let lbl_fs = (font_size * 0.875).max(12.0);
                let (lw, lh) = estimate_text_dimensions(lbl, lbl_fs);
                let lbl_eid = format!("{arrow_eid}-label");
                let lbl_spec = ElementSpec {
                    x: Some(sx + dx / 2.0 - lw / 2.0),
                    y: Some(sy + dy / 2.0 - lh / 2.0),
                    width: Some(lw),
                    height: Some(lh),
                    text: Some(lbl.clone()),
                    container_id: Some(arrow_eid.clone()),
                    font_size: Some(lbl_fs),
                    font_family: Some(1),
                    text_align: Some("center".to_string()),
                    vertical_align: Some("middle".to_string()),
                    ..Default::default()
                };
                elements.push(Value::Object(build_element_object(
                    &lbl_eid,
                    ElementKind::Text,
                    &lbl_spec,
                    is_dark,
                )));
            }
        }
    }

    elements
}

fn barycenter(
    preds: &[usize],
    ranks: &[usize],
    cur_rank: usize,
    pos_in_layer: &[usize],
    fallback: usize,
) -> f64 {
    let mut sum = 0.0;
    let mut count = 0usize;
    for &p in preds {
        if ranks[p] < cur_rank {
            sum += pos_in_layer[p] as f64;
            count += 1;
        }
    }
    if count > 0 {
        sum / (count as f64)
    } else {
        fallback as f64
    }
}

fn collect_subgraph_member_indices(diagram: &FlowchartDiagram, sg_idx: usize) -> Vec<usize> {
    let mut result = Vec::new();
    for (idx, node) in diagram.nodes.iter().enumerate() {
        let mut cur = node.subgraph_idx;
        while let Some(s) = cur {
            if s == sg_idx {
                result.push(idx);
                break;
            }
            cur = diagram.subgraphs[s].parent;
        }
    }
    result
}

/// Computes the nesting depth (maximum child chain height) for every subgraph iteratively
/// in `O(S)` time and `O(1)` call stack depth.
fn compute_subgraph_depths(diagram: &FlowchartDiagram) -> Vec<usize> {
    let count = diagram.subgraphs.len();
    if count == 0 {
        return Vec::new();
    }
    let mut children: Vec<Vec<usize>> = vec![Vec::new(); count];
    let mut has_parent = vec![false; count];
    for (idx, sg) in diagram.subgraphs.iter().enumerate() {
        if let Some(p) = sg.parent {
            if p < count && p != idx {
                children[p].push(idx);
                has_parent[idx] = true;
            }
        }
    }

    let mut depths = vec![0usize; count];
    let mut state = vec![0u8; count]; // 0 = unvisited, 1 = on stack, 2 = done
    let mut stack: Vec<(usize, bool)> = Vec::new();

    for start in 0..count {
        if has_parent[start] || state[start] == 2 {
            continue;
        }
        stack.push((start, false));
        while let Some((node, exiting)) = stack.pop() {
            if exiting {
                let mut d = 0usize;
                for &child in &children[node] {
                    d = d.max(1 + depths[child]);
                }
                depths[node] = d;
                state[node] = 2;
            } else if state[node] == 0 {
                state[node] = 1;
                stack.push((node, true));
                for &child in &children[node] {
                    if state[child] == 0 {
                        stack.push((child, false));
                    }
                }
            }
        }
    }

    depths
}

// ----------------------------------------------------------------------------
// Sequence Diagram Parser & Layout
// ----------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct SeqParticipant {
    label: String,
}

#[derive(Debug, Clone)]
enum SeqItem {
    Message {
        from: String,
        to: String,
        label: String,
        dashed: bool,
        has_arrow: bool,
    },
    Note {
        participant: String,
        text: String,
    },
}

struct SequenceDiagram {
    participants: Vec<SeqParticipant>,
    participant_index: HashMap<String, usize>,
    items: Vec<SeqItem>,
    autonumber: bool,
}

impl SequenceDiagram {
    fn ensure_participant(&mut self, id: &str, alias: Option<&str>) {
        let clean_id = id.trim().to_string();
        if clean_id.is_empty() {
            return;
        }
        if let Some(&idx) = self.participant_index.get(&clean_id) {
            if let Some(a) = alias {
                self.participants[idx].label = clean_mermaid_label(a);
            }
            return;
        }
        let idx = self.participants.len();
        let label = alias
            .map(clean_mermaid_label)
            .unwrap_or_else(|| clean_id.clone());
        self.participants.push(SeqParticipant { label });
        self.participant_index.insert(clean_id, idx);
    }
}

fn parse_sequence_diagram(source: &str) -> Result<SequenceDiagram, String> {
    let mut stmts = source
        .lines()
        .flat_map(split_statements_outside_quotes)
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("%%"));

    let _header = stmts
        .next()
        .ok_or_else(|| "Missing sequenceDiagram header".to_string())?;

    let mut diagram = SequenceDiagram {
        participants: Vec::new(),
        participant_index: HashMap::new(),
        items: Vec::new(),
        autonumber: false,
    };

    for s in stmts {
        let lower = s.to_ascii_lowercase();

        if lower == "autonumber" {
            diagram.autonumber = true;
            continue;
        }

        if starts_with_keyword(&lower, "participant") || starts_with_keyword(&lower, "actor") {
            let kw_len = if starts_with_keyword(&lower, "participant") {
                "participant".len()
            } else {
                "actor".len()
            };
            let rest = s[kw_len..].trim();
            if let Some((id_part, alias_part)) = split_alias_as(rest) {
                diagram.ensure_participant(id_part, Some(alias_part));
            } else {
                diagram.ensure_participant(rest, None);
            }
            continue;
        }

        if starts_with_keyword(&lower, "note") {
            if let Some((target, text)) = parse_seq_note(s) {
                diagram.ensure_participant(&target, None);
                diagram.items.push(SeqItem::Note {
                    participant: target,
                    text,
                });
            }
            continue;
        }

        if starts_with_keyword(&lower, "activate")
            || starts_with_keyword(&lower, "deactivate")
            || starts_with_keyword(&lower, "loop")
            || starts_with_keyword(&lower, "alt")
            || starts_with_keyword(&lower, "else")
            || starts_with_keyword(&lower, "opt")
            || starts_with_keyword(&lower, "par")
            || starts_with_keyword(&lower, "and")
            || starts_with_keyword(&lower, "critical")
            || starts_with_keyword(&lower, "option")
            || starts_with_keyword(&lower, "break")
            || starts_with_keyword(&lower, "rect")
            || lower == "end"
            || starts_with_keyword(&lower, "title")
            || starts_with_keyword(&lower, "box")
        {
            continue;
        }

        if let Some((from, to, label, dashed, has_arrow)) = parse_seq_message(s) {
            if diagram.participants.len() >= MAX_MERMAID_NODES {
                return Err(format!(
                    "sequenceDiagram exceeds maximum participant limit ({MAX_MERMAID_NODES})"
                ));
            }
            if diagram.items.len() >= MAX_MERMAID_EDGES {
                return Err(format!(
                    "sequenceDiagram exceeds maximum item limit ({MAX_MERMAID_EDGES})"
                ));
            }
            diagram.ensure_participant(&from, None);
            diagram.ensure_participant(&to, None);
            diagram.items.push(SeqItem::Message {
                from,
                to,
                label,
                dashed,
                has_arrow,
            });
        }
    }

    if diagram.participants.len() > MAX_MERMAID_NODES {
        return Err(format!(
            "sequenceDiagram exceeds maximum participant limit ({MAX_MERMAID_NODES})"
        ));
    }

    if diagram.participants.is_empty() {
        return Err("sequenceDiagram contains no participants or messages".to_string());
    }
    Ok(diagram)
}

fn split_alias_as(rest: &str) -> Option<(&str, &str)> {
    let lower = rest.to_ascii_lowercase();
    let idx = lower.find(" as ")?;
    Some((rest[..idx].trim(), rest[idx + 4..].trim()))
}

fn parse_seq_note(line: &str) -> Option<(String, String)> {
    let colon = line.find(':')?;
    let lhs = line[..colon].trim();
    let text = clean_mermaid_label(&line[colon + 1..]);
    let target = lhs
        .split_whitespace()
        .last()?
        .split(',')
        .next()?
        .trim()
        .to_string();
    if target.is_empty() {
        None
    } else {
        Some((target, text))
    }
}

fn parse_seq_message(line: &str) -> Option<(String, String, String, bool, bool)> {
    let (lhs, label) = match line.find(':') {
        Some(pos) => (line[..pos].trim(), clean_mermaid_label(&line[pos + 1..])),
        None => (line.trim(), String::new()),
    };

    let operators: &[(&str, bool, bool)] = &[
        ("-->>", true, true),
        ("->>", false, true),
        ("-->", true, true),
        ("->", false, false),
        ("--x", true, true),
        ("-x", false, true),
        ("--)", true, true),
        ("-)", false, true),
    ];

    for &(op, dashed, has_arrow) in operators {
        if let Some(pos) = lhs.find(op) {
            let from = lhs[..pos].trim().trim_end_matches(['+', '-']).trim();
            let to = lhs[pos + op.len()..]
                .trim()
                .trim_start_matches(['+', '-'])
                .trim();
            if !from.is_empty() && !to.is_empty() {
                return Some((from.to_string(), to.to_string(), label, dashed, has_arrow));
            }
        }
    }
    None
}

fn layout_sequence_diagram(
    diagram: &SequenceDiagram,
    id_prefix: &str,
    font_size: f64,
    is_dark: bool,
) -> Vec<Value> {
    let p_count = diagram.participants.len();
    let box_h = 52.0;
    let top_y = 40.0;
    let msg_spacing = 64.0;
    let item_count = diagram.items.len().max(1);
    let lifeline_len = 48.0 + (item_count as f64) * msg_spacing + 32.0;
    let bottom_y = top_y + box_h + lifeline_len;

    let box_widths: Vec<f64> = diagram
        .participants
        .iter()
        .map(|p| {
            let (tw, _) = estimate_text_dimensions(&p.label, font_size);
            (tw + 40.0).max(130.0)
        })
        .collect();

    // Compute x centers so neither boxes nor adjacent message labels collide.
    let mut center_x = vec![0.0_f64; p_count];
    let mut cursor_x = 40.0;
    for i in 0..p_count {
        let w = box_widths[i];
        center_x[i] = cursor_x + w / 2.0;
        cursor_x += w + 80.0;
    }

    let mut elements = Vec::new();
    let stroke_box = if is_dark { "#818cf8" } else { "#4f46e5" };
    let bg_box = if is_dark { "#1e293b" } else { "#eef2ff" };
    let lifeline_stroke = if is_dark { "#71717a" } else { "#94a3b8" };

    // 1. Lifelines (behind participant boxes & messages).
    for (i, &cx) in center_x.iter().enumerate() {
        let line_id = format!("{id_prefix}-lifeline-{}", i + 1);
        let line_spec = ElementSpec {
            x: Some(cx),
            y: Some(top_y + box_h),
            width: Some(0.0),
            height: Some(lifeline_len),
            points: Some(vec![[0.0, 0.0], [0.0, lifeline_len]]),
            stroke_color: Some(lifeline_stroke.to_string()),
            stroke_style: Some("dashed".to_string()),
            stroke_width: Some(1.5),
            ..Default::default()
        };
        elements.push(Value::Object(build_element_object(
            &line_id,
            ElementKind::Line,
            &line_spec,
            is_dark,
        )));
    }

    // 2. Top & bottom participant boxes + bound labels.
    for (i, p) in diagram.participants.iter().enumerate() {
        let w = box_widths[i];
        let x = center_x[i] - w / 2.0;
        let (tw, th) = estimate_text_dimensions(&p.label, font_size);

        for (tag, y) in [("top", top_y), ("bottom", bottom_y)] {
            let box_id = format!("{id_prefix}-p-{}-{tag}", i + 1);
            let box_spec = ElementSpec {
                x: Some(x),
                y: Some(y),
                width: Some(w),
                height: Some(box_h),
                stroke_color: Some(stroke_box.to_string()),
                background_color: Some(bg_box.to_string()),
                fill_style: Some("solid".to_string()),
                roundness: Some(json!({ "type": 3 })),
                ..Default::default()
            };
            elements.push(Value::Object(build_element_object(
                &box_id,
                ElementKind::Rectangle,
                &box_spec,
                is_dark,
            )));

            let text_id = format!("{box_id}-text");
            let text_spec = ElementSpec {
                x: Some(x + (w - tw) / 2.0),
                y: Some(y + (box_h - th) / 2.0),
                width: Some(tw),
                height: Some(th),
                text: Some(p.label.clone()),
                container_id: Some(box_id),
                font_size: Some(font_size),
                font_family: Some(1),
                text_align: Some("center".to_string()),
                vertical_align: Some("middle".to_string()),
                ..Default::default()
            };
            elements.push(Value::Object(build_element_object(
                &text_id,
                ElementKind::Text,
                &text_spec,
                is_dark,
            )));
        }
    }

    // 3. Messages & Notes.
    let mut msg_num = 0usize;
    for (idx, item) in diagram.items.iter().enumerate() {
        let y = top_y + box_h + 44.0 + (idx as f64) * msg_spacing;
        match item {
            SeqItem::Message {
                from,
                to,
                label,
                dashed,
                has_arrow,
            } => {
                msg_num += 1;
                let Some(&fi) = diagram.participant_index.get(from) else {
                    continue;
                };
                let Some(&ti) = diagram.participant_index.get(to) else {
                    continue;
                };
                let sx = center_x[fi];
                let ex = center_x[ti];
                let display_label = if diagram.autonumber && !label.is_empty() {
                    format!("{msg_num}. {label}")
                } else {
                    label.clone()
                };

                let arrow_id = format!("{id_prefix}-msg-{}", idx + 1);
                let (dx, dy): (f64, f64) = if fi == ti {
                    (64.0, 22.0)
                } else {
                    (ex - sx, 0.0)
                };
                let arrow_spec = ElementSpec {
                    x: Some(sx),
                    y: Some(y),
                    width: Some(dx.abs()),
                    height: Some(dy.abs()),
                    points: Some(vec![[0.0, 0.0], [dx, dy]]),
                    stroke_style: Some(if *dashed { "dashed" } else { "solid" }.to_string()),
                    end_arrowhead: if *has_arrow {
                        Some("arrow".to_string())
                    } else {
                        None
                    },
                    ..Default::default()
                };
                let mut arrow_obj =
                    build_element_object(&arrow_id, ElementKind::Arrow, &arrow_spec, is_dark);
                if !*has_arrow {
                    arrow_obj.insert("endArrowhead".to_string(), Value::Null);
                }
                elements.push(Value::Object(arrow_obj));

                if !display_label.is_empty() {
                    let lbl_fs = (font_size * 0.9).max(12.0);
                    let (lw, lh) = estimate_text_dimensions(&display_label, lbl_fs);
                    let lbl_id = format!("{arrow_id}-label");
                    let lbl_x = sx + dx / 2.0 - lw / 2.0;
                    let lbl_y = y - lh - 4.0;
                    let lbl_spec = ElementSpec {
                        x: Some(lbl_x),
                        y: Some(lbl_y),
                        width: Some(lw),
                        height: Some(lh),
                        text: Some(display_label),
                        font_size: Some(lbl_fs),
                        font_family: Some(1),
                        text_align: Some("center".to_string()),
                        ..Default::default()
                    };
                    elements.push(Value::Object(build_element_object(
                        &lbl_id,
                        ElementKind::Text,
                        &lbl_spec,
                        is_dark,
                    )));
                }
            }
            SeqItem::Note { participant, text } => {
                let Some(&pi) = diagram.participant_index.get(participant) else {
                    continue;
                };
                let lbl_fs = (font_size * 0.875).max(12.0);
                let (tw, th) = estimate_text_dimensions(text, lbl_fs);
                let nw = (tw + 24.0).max(90.0);
                let nh = (th + 16.0).max(36.0);
                let nx = center_x[pi] - nw / 2.0;
                let ny = y - nh / 2.0;
                let note_id = format!("{id_prefix}-note-{}", idx + 1);
                let note_bg = if is_dark { "#422006" } else { "#fef9c3" };
                let note_stroke = if is_dark { "#eab308" } else { "#ca8a04" };
                let note_spec = ElementSpec {
                    x: Some(nx),
                    y: Some(ny),
                    width: Some(nw),
                    height: Some(nh),
                    stroke_color: Some(note_stroke.to_string()),
                    background_color: Some(note_bg.to_string()),
                    fill_style: Some("solid".to_string()),
                    ..Default::default()
                };
                elements.push(Value::Object(build_element_object(
                    &note_id,
                    ElementKind::Rectangle,
                    &note_spec,
                    is_dark,
                )));

                let txt_id = format!("{note_id}-text");
                let txt_spec = ElementSpec {
                    x: Some(nx + (nw - tw) / 2.0),
                    y: Some(ny + (nh - th) / 2.0),
                    width: Some(tw),
                    height: Some(th),
                    text: Some(text.clone()),
                    container_id: Some(note_id),
                    font_size: Some(lbl_fs),
                    font_family: Some(1),
                    text_align: Some("center".to_string()),
                    vertical_align: Some("middle".to_string()),
                    ..Default::default()
                };
                elements.push(Value::Object(build_element_object(
                    &txt_id,
                    ElementKind::Text,
                    &txt_spec,
                    is_dark,
                )));
            }
        }
    }

    elements
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_scene_builder_and_zero_freeze_normalization() {
        let mut scene = ExcalidrawScene::new(None, Some("light"), None);
        let specs = vec![
            ElementSpec {
                id: Some("box-a".to_string()),
                kind: Some(ElementKind::Rectangle),
                x: Some(40.0),
                y: Some(40.0),
                width: Some(160.0),
                height: Some(70.0),
                label: Some("Frontend".to_string()),
                stroke_color: Some("#1e40af".to_string()),
                background_color: Some("#dbeafe".to_string()),
                ..Default::default()
            },
            ElementSpec {
                id: Some("box-b".to_string()),
                kind: Some(ElementKind::Diamond),
                x: Some(320.0),
                y: Some(40.0),
                width: Some(140.0),
                height: Some(80.0),
                label: Some("Auth?".to_string()),
                ..Default::default()
            },
            ElementSpec {
                id: Some("link-ab".to_string()),
                kind: Some(ElementKind::Arrow),
                from_id: Some("box-a".to_string()),
                to_id: Some("box-b".to_string()),
                label: Some("JWT".to_string()),
                ..Default::default()
            },
        ];

        let outcome = scene
            .apply_draw(
                &specs,
                DrawMode::Append,
                &[],
                &["box-a".into(), "box-b".into()],
                Some("grp-1"),
            )
            .expect("draw succeeds");
        assert_eq!(outcome.added_ids.len(), 6); // 3 shapes/arrows + 3 bound labels

        let (json_str, summary) = scene.to_json_validated(true).expect("valid excalidraw");
        assert_eq!(summary.version, 2);
        assert_eq!(summary.element_count, 6);
        assert_eq!(summary.non_deleted_count, 6);
        assert_eq!(summary.app_state_theme.as_deref(), Some("light"));

        let inspected = inspect_scene(&json_str, true, false).expect("inspect ok");
        assert_eq!(inspected.diagnostics.issue_count(), 0);
        assert_eq!(inspected.groups.get("grp-1").copied(), Some(2));
    }

    #[test]
    fn test_zero_freeze_normalization_fixes_corrupt_elements() {
        let raw = json!({
            "type": "excalidraw",
            "version": 2,
            "elements": [
                {
                    "id": "dup",
                    "type": "rectangle",
                    "x": 100.0,
                    "y": 100.0,
                    "width": 120.0,
                    "height": 60.0,
                    "locked": true,
                    "containerId": "should-be-removed",
                    "boundElements": [{ "id": "missing-id", "type": "arrow" }]
                },
                {
                    "id": "dup",
                    "type": "ellipse",
                    "x": 300.0,
                    "y": 100.0,
                    "width": 100.0,
                    "height": 80.0,
                    "locked": true
                },
                {
                    "id": "arr-1",
                    "type": "arrow",
                    "x": 50.0,
                    "y": 60.0,
                    "points": [[10.0, 20.0], [110.0, 20.0], [160.0, 70.0]],
                    "startBinding": { "elementId": "dup", "focus": 0.0, "gap": 1.0 },
                    "endBinding": { "elementId": "ghost-node", "focus": 0.0, "gap": 1.0 },
                    "locked": true
                }
            ],
            "appState": { "theme": "light" },
            "files": {}
        });

        let mut scene = ExcalidrawScene::from_json_str(&raw.to_string()).expect("parse ok");
        let pre_inspect = inspect_scene(&raw.to_string(), false, false).expect("pre inspect");
        assert!(pre_inspect.diagnostics.issue_count() > 0);

        scene.normalize();
        let (clean_json, _) = scene
            .to_json_validated(false)
            .expect("valid after normalize");
        let post_inspect = inspect_scene(&clean_json, true, false).expect("post inspect");
        assert_eq!(post_inspect.diagnostics.issue_count(), 0);

        // Check normalized arrow origin shift & 2-point clamp & dangling endBinding removal.
        let arr = scene.elements[2].as_object().unwrap();
        assert_eq!(arr["x"], json!(60.0));
        assert_eq!(arr["y"], json!(80.0));
        assert_eq!(arr["points"], json!([[0.0, 0.0], [150.0, 50.0]]));
        assert!(arr["startBinding"].is_object());
        assert!(arr["endBinding"].is_null());

        // Check non-text containerId stripped & reciprocal boundElements added on "dup".
        let box0 = scene.elements[0].as_object().unwrap();
        assert!(!box0.contains_key("containerId"));
        assert_eq!(box0["locked"], json!(false));
        assert_eq!(
            box0["boundElements"],
            json!([{ "id": "arr-1", "type": "arrow" }])
        );
        // Second "dup" got deduplicated ID.
        assert_eq!(scene.elements[1]["id"], json!("dup-2"));
    }

    #[test]
    fn test_mermaid_flowchart_all_directions_shapes_edges_and_subgraphs() {
        for dir in ["TD", "TB", "LR", "RL", "BT"] {
            let src = format!(
                "flowchart {dir}\n\
                 subgraph Backend\n\
                   A[Client] -->|HTTP| B(API Gateway)\n\
                   B -.->|Validate| C{{Auth?}}\n\
                 end\n\
                 C ==>|OK| D((Done))\n\
                 D --- A\n"
            );
            let out = convert_mermaid_to_excalidraw(&src, &MermaidConversionOptions::default())
                .expect("flowchart conversion succeeds");
            assert_eq!(out.stats.diagram_type, "flowchart");
            assert_eq!(out.stats.node_count, 4);
            assert_eq!(out.stats.edge_count, 4);
            assert_eq!(out.stats.subgraph_count, 1);

            let (json_str, summary) = out.scene.to_json_validated(false).expect("valid scene");
            assert!(summary.non_deleted_count >= 10);
            let inspected = inspect_scene(&json_str, false, false).expect("inspect ok");
            assert_eq!(inspected.diagnostics.issue_count(), 0);
        }
    }

    #[test]
    fn test_mermaid_sequence_diagram_conversion() {
        let src = "\
sequenceDiagram
    autonumber
    participant C as Client
    participant S as Server
    C->>S: POST /login
    Note over S: Verify token
    S-->>C: 200 OK
    S->>S: Audit log
";
        let out = convert_mermaid_to_excalidraw(
            src,
            &MermaidConversionOptions {
                theme: Some("dark".to_string()),
                ..Default::default()
            },
        )
        .expect("sequence conversion succeeds");

        assert_eq!(out.stats.diagram_type, "sequence");
        assert_eq!(out.stats.participant_count, 2);
        assert_eq!(out.stats.message_count, 4);

        let (json_str, summary) = out.scene.to_json_validated(false).expect("valid scene");
        assert_eq!(summary.app_state_theme.as_deref(), Some("dark"));
        let inspected = inspect_scene(&json_str, false, false).expect("inspect ok");
        assert_eq!(inspected.diagnostics.issue_count(), 0);
    }

    #[test]
    fn test_mermaid_markdown_fence_and_security_blocking() {
        let unsafe_mmd = "graph TD\nstyle A fill:url(https://evil.example/x.png)\nA --> B\n";
        let err = convert_mermaid_to_excalidraw(unsafe_mmd, &MermaidConversionOptions::default())
            .expect_err("unsafe CSS url must be blocked by prepare_mermaid_source");
        assert!(err.contains("CSS") || err.contains("not supported"));

        let md = "# Architecture\n\n```mermaid\ngraph LR\n  A[Start] -- go --> B[End]\n```\n";
        let out = convert_mermaid_to_excalidraw(md, &MermaidConversionOptions::default())
            .expect("fenced mermaid in markdown converts");
        assert_eq!(out.stats.node_count, 2);
        assert_eq!(out.stats.edge_count, 1);
    }

    #[test]
    fn test_deep_mermaid_subgraphs_bounded_no_stack_overflow() {
        // 64 nested subgraphs succeed without recursion overflow.
        let mut ok_src = String::from("flowchart TD\n");
        for i in 0..MAX_MERMAID_SUBGRAPH_DEPTH {
            ok_src.push_str(&format!("subgraph s{i}\n"));
        }
        ok_src.push_str("A[Leaf] --> B[End]\n");
        for _ in 0..MAX_MERMAID_SUBGRAPH_DEPTH {
            ok_src.push_str("end\n");
        }
        let ok_out = convert_mermaid_to_excalidraw(&ok_src, &MermaidConversionOptions::default())
            .expect("max allowed depth should convert cleanly");
        assert_eq!(ok_out.stats.subgraph_count, MAX_MERMAID_SUBGRAPH_DEPTH);

        // 200 nested subgraphs return a clean Err instead of stack-overflowing.
        let mut deep_src = String::from("flowchart TD\n");
        for i in 0..200 {
            deep_src.push_str(&format!("subgraph s{i}\n"));
        }
        deep_src.push_str("A --> B\n");
        for _ in 0..200 {
            deep_src.push_str("end\n");
        }
        let err = convert_mermaid_to_excalidraw(&deep_src, &MermaidConversionOptions::default())
            .expect_err("over-deep subgraphs must be rejected cleanly");
        assert!(err.contains("depth"), "unexpected error: {err}");
    }

    #[test]
    fn test_mermaid_cartesian_edge_blowup_and_element_cap_rejected() {
        let lhs: Vec<String> = (0..100).map(|i| format!("L{i}")).collect();
        let rhs: Vec<String> = (0..100).map(|i| format!("R{i}")).collect();
        let blowup = format!(
            "flowchart LR\n{} --> {}\n",
            lhs.join(" & "),
            rhs.join(" & ")
        );
        let err = convert_mermaid_to_excalidraw(&blowup, &MermaidConversionOptions::default())
            .expect_err("10,000 Cartesian edges must exceed MAX_MERMAID_EDGES");
        assert!(err.contains("edge limit"), "unexpected error: {err}");

        // apply_draw rejects > MAX_EXCALIDRAW_ELEMENTS, and normalize_elements caps direct inputs.
        let mut scene = ExcalidrawScene::new(None, None, None);
        let too_many: Vec<ElementSpec> = (0..=MAX_EXCALIDRAW_ELEMENTS)
            .map(|i| ElementSpec {
                id: Some(format!("el-{i}")),
                kind: Some(ElementKind::Rectangle),
                ..Default::default()
            })
            .collect();
        let draw_err = scene
            .apply_draw(&too_many, DrawMode::Append, &[], &[], None)
            .expect_err("apply_draw must enforce MAX_EXCALIDRAW_ELEMENTS");
        assert!(draw_err.contains("maximum"), "unexpected error: {draw_err}");

        let raw_oversize: Vec<Value> = (0..MAX_EXCALIDRAW_ELEMENTS + 25)
            .map(|i| json!({ "id": format!("r-{i}"), "type": "rectangle" }))
            .collect();
        let normalized = normalize_elements(raw_oversize);
        assert_eq!(normalized.len(), MAX_EXCALIDRAW_ELEMENTS);
    }

    #[test]
    fn test_single_line_semicolon_separated_mermaid_flowchart_and_sequence() {
        let flow = "flowchart TD; A[User] -->|HTTPS| B[Worker];";
        let out = convert_mermaid_to_excalidraw(flow, &MermaidConversionOptions::default())
            .expect("single-line semicolon flowchart must convert");
        assert_eq!(out.stats.diagram_type, "flowchart");
        assert_eq!(out.stats.node_count, 2);
        assert_eq!(out.stats.edge_count, 1);

        let nested = "flowchart LR; subgraph Core; A[x;y] --> B(ok;done); end; B --> C{z;w};";
        let nested_out =
            convert_mermaid_to_excalidraw(nested, &MermaidConversionOptions::default())
                .expect("semicolons inside brackets/parens/braces must not split statements");
        assert_eq!(nested_out.stats.node_count, 3);
        assert_eq!(nested_out.stats.edge_count, 2);
        assert_eq!(nested_out.stats.subgraph_count, 1);

        let seq = "sequenceDiagram; participant U as User; participant W as Worker; U->>W: HTTPS;";
        let seq_out = convert_mermaid_to_excalidraw(seq, &MermaidConversionOptions::default())
            .expect("single-line semicolon sequenceDiagram must convert");
        assert_eq!(seq_out.stats.diagram_type, "sequence");
        assert_eq!(seq_out.stats.participant_count, 2);
        assert_eq!(seq_out.stats.message_count, 1);
    }
}
