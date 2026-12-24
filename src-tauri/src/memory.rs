use crate::storage::resolve_project_storage_dir;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const MEMORY_TYPES: [&str; 6] = [
    "architecture",
    "decision",
    "bug",
    "pattern",
    "handoff",
    "note",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryNote {
    pub slug: String,
    pub title: String,
    pub memory_type: String,
    pub tags: Vec<String>,
    pub author: String,
    pub created_at: String,
    pub updated_at: String,
    pub content: String,
    pub links: Vec<String>,
    pub backlinks: Vec<String>,
    pub word_count: usize,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemorySummary {
    pub slug: String,
    pub title: String,
    pub memory_type: String,
    pub tags: Vec<String>,
    pub author: String,
    pub created_at: String,
    pub updated_at: String,
    pub links: Vec<String>,
    pub backlinks: Vec<String>,
    pub word_count: usize,
    pub excerpt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemorySearchHit {
    pub slug: String,
    pub title: String,
    pub memory_type: String,
    pub tags: Vec<String>,
    pub author: String,
    pub updated_at: String,
    pub score: f64,
    pub snippet: String,
    pub links: Vec<String>,
    pub backlinks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub id: String,
    pub title: String,
    pub memory_type: String,
    pub tags: Vec<String>,
    pub degree: usize,
    pub word_count: usize,
    pub updated_at: String,
    pub ghost: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphStats {
    pub total_notes: usize,
    pub total_links: usize,
    pub orphan_count: usize,
    pub ghost_count: usize,
    pub by_type: HashMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryGraph {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub stats: GraphStats,
}

#[derive(Debug, Clone, Default)]
pub struct WriteMemoryInput {
    pub slug: String,
    pub title: Option<String>,
    pub memory_type: Option<String>,
    pub tags: Option<Vec<String>>,
    pub links: Option<Vec<String>>,
    pub content: String,
    pub author: Option<String>,
}

pub fn memory_dir(project_path: &str) -> Result<PathBuf, String> {
    let dir = resolve_project_storage_dir(project_path)?.join("memory");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create memory directory: {}", e))?;
    Ok(dir)
}

pub fn sanitize_slug(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches(".md");
    let mut out = String::with_capacity(trimmed.len());
    let mut prev_dash = false;

    for ch in trimmed.chars() {
        let lower = normalize_char(ch);
        if lower.is_ascii_alphanumeric() {
            out.push(lower);
            prev_dash = false;
        } else if (lower == '-' || lower == '_' || lower.is_whitespace() || lower == '/')
            && !prev_dash
            && !out.is_empty()
        {
            out.push('-');
            prev_dash = true;
        }
    }

    let cleaned = out.trim_matches('-').to_string();
    if cleaned.is_empty() {
        return Err("Memory slug must contain at least one letter or digit.".to_string());
    }
    if cleaned.len() > 80 {
        return Ok(cleaned[..80].trim_end_matches('-').to_string());
    }
    Ok(cleaned)
}

pub fn normalize_memory_type(raw: Option<&str>) -> String {
    let candidate = raw.unwrap_or("note").trim().to_ascii_lowercase();
    if MEMORY_TYPES.contains(&candidate.as_str()) {
        candidate
    } else {
        "note".to_string()
    }
}

fn normalize_char(ch: char) -> char {
    match ch.to_lowercase().next().unwrap_or(ch) {
        'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
        'é' | 'è' | 'ê' | 'ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' => 'i',
        'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
        'ú' | 'ù' | 'û' | 'ü' => 'u',
        'ç' => 'c',
        'ñ' => 'n',
        other => other,
    }
}

fn normalize_text_for_search(input: &str) -> String {
    input.chars().map(normalize_char).collect()
}

fn tokenize(input: &str) -> Vec<String> {
    let normalized = normalize_text_for_search(input);
    normalized
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
        .map(|s| s.trim_matches(['-', '_']))
        .filter(|s| s.len() >= 2)
        .map(ToString::to_string)
        .collect()
}

fn clean_tags(tags: Vec<String>) -> Vec<String> {
    let mut set = BTreeSet::new();
    for raw in tags {
        for piece in raw.split(',') {
            let tag: String = piece
                .trim()
                .trim_start_matches('#')
                .chars()
                .map(normalize_char)
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect();
            if !tag.is_empty() {
                set.insert(tag);
            }
        }
    }
    set.into_iter().collect()
}

fn humanize_slug(slug: &str) -> String {
    slug.split('-')
        .filter(|s| !s.is_empty())
        .map(|word| {
            let mut chars = word.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Extracts unique `[[slug]]` and `[[slug|Alias]]` wikilinks while ignoring fenced code blocks.
pub fn extract_wikilinks(markdown: &str) -> Vec<String> {
    let mut links = BTreeSet::new();
    let mut in_code_fence = false;

    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") {
            in_code_fence = !in_code_fence;
            continue;
        }
        if in_code_fence {
            continue;
        }

        let bytes = line.as_bytes();
        let mut i = 0;
        while i + 3 < bytes.len() {
            if bytes[i] == b'[' && bytes[i + 1] == b'[' {
                let start = i + 2;
                if let Some(rel_end) = line[start..].find("]]") {
                    let raw_inner = &line[start..start + rel_end];
                    let target_part = raw_inner
                        .split('|')
                        .next()
                        .unwrap_or("")
                        .split('#')
                        .next()
                        .unwrap_or("")
                        .trim();
                    if let Ok(slug) = sanitize_slug(target_part) {
                        links.insert(slug);
                    }
                    i = start + rel_end + 2;
                    continue;
                }
            }
            i += 1;
        }
    }

    links.into_iter().collect()
}

#[derive(Debug, Default)]
struct ParsedFrontmatter {
    title: Option<String>,
    memory_type: Option<String>,
    tags: Vec<String>,
    author: Option<String>,
    created_at: Option<String>,
    updated_at: Option<String>,
}

fn parse_markdown_file(slug: &str, raw: &str, file_path: &Path) -> MemoryNote {
    let normalized = raw.replace("\r\n", "\n");
    let mut fm = ParsedFrontmatter::default();
    let body: &str;

    if let Some(rest) = normalized.strip_prefix("---\n") {
        if let Some(end_idx) = rest.find("\n---\n") {
            let header = &rest[..end_idx];
            parse_frontmatter_lines(header, &mut fm);
            body = rest[end_idx + 5..].trim_start_matches('\n');
        } else if let Some(header) = rest.strip_suffix("\n---") {
            parse_frontmatter_lines(header, &mut fm);
            body = "";
        } else {
            body = normalized.as_str();
        }
    } else {
        body = normalized.as_str();
    }

    let now = Utc::now().to_rfc3339();
    let title = fm
        .title
        .filter(|t| !t.trim().is_empty())
        .or_else(|| extract_first_heading(body))
        .unwrap_or_else(|| humanize_slug(slug));
    let memory_type = normalize_memory_type(fm.memory_type.as_deref());
    let tags = clean_tags(fm.tags);
    let author = fm
        .author
        .filter(|a| !a.trim().is_empty())
        .unwrap_or_else(|| "human".to_string());
    let created_at = fm.created_at.unwrap_or_else(|| now.clone());
    let updated_at = fm.updated_at.unwrap_or_else(|| created_at.clone());
    let links: Vec<String> = extract_wikilinks(body)
        .into_iter()
        .filter(|target| target != slug)
        .collect();
    let word_count = body.split_whitespace().count();

    MemoryNote {
        slug: slug.to_string(),
        title,
        memory_type,
        tags,
        author,
        created_at,
        updated_at,
        content: body.to_string(),
        links,
        backlinks: Vec::new(),
        word_count,
        file_path: file_path.to_string_lossy().to_string(),
    }
}

fn parse_frontmatter_lines(header: &str, fm: &mut ParsedFrontmatter) {
    let mut in_tags_list = false;
    for line in header.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if in_tags_list {
            if let Some(item) = trimmed.strip_prefix('-') {
                let tag = unquote(item.trim());
                if !tag.is_empty() {
                    fm.tags.push(tag);
                }
                continue;
            } else {
                in_tags_list = false;
            }
        }

        let Some((key, val)) = trimmed.split_once(':') else {
            continue;
        };
        let key = key.trim().to_ascii_lowercase();
        let val = val.trim();
        match key.as_str() {
            "title" => fm.title = Some(unquote(val)),
            "type" => fm.memory_type = Some(unquote(val)),
            "author" => fm.author = Some(unquote(val)),
            "created_at" | "created" => fm.created_at = Some(unquote(val)),
            "updated_at" | "updated" => fm.updated_at = Some(unquote(val)),
            "tags" => {
                if val.is_empty() {
                    in_tags_list = true;
                } else {
                    let inner = val.trim_start_matches('[').trim_end_matches(']');
                    for part in inner.split(',') {
                        let cleaned = unquote(part.trim());
                        if !cleaned.is_empty() {
                            fm.tags.push(cleaned);
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

fn unquote(val: &str) -> String {
    let trimmed = val.trim();
    if (trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2)
        || (trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2)
    {
        trimmed[1..trimmed.len() - 1]
            .replace("\\\"", "\"")
            .replace("\\\\", "\\")
    } else {
        trimmed.to_string()
    }
}

fn escape_yaml_string(val: &str) -> String {
    if val.contains(':') || val.contains('#') || val.contains('"') || val.contains('[') {
        format!("\"{}\"", val.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        val.to_string()
    }
}

fn extract_first_heading(body: &str) -> Option<String> {
    for line in body.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("# ") {
            let heading = rest.trim();
            if !heading.is_empty() {
                return Some(heading.to_string());
            }
        }
    }
    None
}

fn serialize_markdown_note(note: &MemoryNote) -> String {
    let tags_str = note.tags.join(", ");
    format!(
        "---\ntitle: {}\ntype: {}\ntags: [{}]\nauthor: {}\ncreated_at: {}\nupdated_at: {}\n---\n\n{}\n",
        escape_yaml_string(&note.title),
        note.memory_type,
        tags_str,
        escape_yaml_string(&note.author),
        note.created_at,
        note.updated_at,
        note.content.trim_end()
    )
}

fn write_text_atomic(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("md.{}.tmp", Uuid::new_v4()));
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn load_all_notes_from_dir(dir: &Path) -> Vec<MemoryNote> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut notes = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let is_md = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("md"))
            .unwrap_or(false);
        if !is_md {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(slug) = sanitize_slug(stem) else {
            continue;
        };
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        notes.push(parse_markdown_file(&slug, &raw, &path));
    }

    // Populate backlinks across all loaded notes
    let mut backlinks_map: HashMap<String, BTreeSet<String>> = HashMap::new();
    for note in &notes {
        for target in &note.links {
            backlinks_map
                .entry(target.clone())
                .or_default()
                .insert(note.slug.clone());
        }
    }
    for note in &mut notes {
        if let Some(sources) = backlinks_map.remove(&note.slug) {
            note.backlinks = sources.into_iter().collect();
        }
    }

    notes.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then(a.slug.cmp(&b.slug)));
    notes
}

fn build_excerpt(content: &str, max_chars: usize) -> String {
    let collapsed: String = content
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with("```"))
        .collect::<Vec<_>>()
        .join(" ");
    if collapsed.chars().count() <= max_chars {
        collapsed
    } else {
        let prefix: String = collapsed.chars().take(max_chars).collect();
        format!("{}...", prefix.trim_end())
    }
}

fn build_search_snippet(content: &str, terms: &[String], max_chars: usize) -> String {
    let flat: String = content
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if flat.is_empty() {
        return String::new();
    }

    let normalized = normalize_text_for_search(&flat);
    let mut match_char_pos: Option<usize> = None;
    for term in terms {
        if let Some(byte_idx) = normalized.find(term.as_str()) {
            let char_idx = normalized[..byte_idx].chars().count();
            match_char_pos = Some(match_char_pos.map_or(char_idx, |prev| prev.min(char_idx)));
        }
    }

    let chars: Vec<char> = flat.chars().collect();
    if chars.len() <= max_chars {
        return flat;
    }

    let center = match_char_pos.unwrap_or(0);
    let start = center.saturating_sub(max_chars / 3);
    let end = (start + max_chars).min(chars.len());
    let slice: String = chars[start..end].iter().collect();
    let prefix = if start > 0 { "..." } else { "" };
    let suffix = if end < chars.len() { "..." } else { "" };
    format!("{}{}{}", prefix, slice.trim(), suffix)
}

fn note_to_summary(note: &MemoryNote) -> MemorySummary {
    MemorySummary {
        slug: note.slug.clone(),
        title: note.title.clone(),
        memory_type: note.memory_type.clone(),
        tags: note.tags.clone(),
        author: note.author.clone(),
        created_at: note.created_at.clone(),
        updated_at: note.updated_at.clone(),
        links: note.links.clone(),
        backlinks: note.backlinks.clone(),
        word_count: note.word_count,
        excerpt: build_excerpt(&note.content, 160),
    }
}

pub fn list_memories(
    project_path: &str,
    filter_type: Option<&str>,
    filter_tag: Option<&str>,
) -> Result<Vec<MemorySummary>, String> {
    let dir = memory_dir(project_path)?;
    let notes = load_all_notes_from_dir(&dir);
    let type_filter = filter_type
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| !t.is_empty() && t != "all");
    let tag_filter = filter_tag
        .map(|t| normalize_text_for_search(t.trim().trim_start_matches('#')))
        .filter(|t| !t.is_empty());

    let filtered = notes
        .iter()
        .filter(|note| {
            if let Some(ref tf) = type_filter {
                if &note.memory_type != tf {
                    return false;
                }
            }
            if let Some(ref tg) = tag_filter {
                if !note.tags.iter().any(|t| t == tg) {
                    return false;
                }
            }
            true
        })
        .map(note_to_summary)
        .collect();

    Ok(filtered)
}

pub fn read_memory(project_path: &str, raw_slug: &str) -> Result<MemoryNote, String> {
    let slug = sanitize_slug(raw_slug)?;
    let dir = memory_dir(project_path)?;
    let notes = load_all_notes_from_dir(&dir);
    notes
        .into_iter()
        .find(|n| n.slug == slug)
        .ok_or_else(|| format!("Memory '{}' not found.", slug))
}

pub fn write_memory(project_path: &str, input: WriteMemoryInput) -> Result<MemoryNote, String> {
    let slug = sanitize_slug(&input.slug)?;
    let dir = memory_dir(project_path)?;
    let path = dir.join(format!("{}.md", slug));
    let now = Utc::now().to_rfc3339();

    let existing = if path.exists() {
        fs::read_to_string(&path)
            .ok()
            .map(|raw| parse_markdown_file(&slug, &raw, &path))
    } else {
        None
    };

    let mut content = input.content.replace("\r\n", "\n");
    if let Some(ref extra_links) = input.links {
        content = ensure_links_in_content(&content, extra_links, &slug);
    }

    let title = input
        .title
        .filter(|t| !t.trim().is_empty())
        .or_else(|| existing.as_ref().map(|e| e.title.clone()))
        .or_else(|| extract_first_heading(&content))
        .unwrap_or_else(|| humanize_slug(&slug));

    let memory_type = match input.memory_type.as_deref() {
        Some(t) if !t.trim().is_empty() => normalize_memory_type(Some(t)),
        _ => existing
            .as_ref()
            .map(|e| e.memory_type.clone())
            .unwrap_or_else(|| "note".to_string()),
    };

    let tags = match input.tags {
        Some(t) => clean_tags(t),
        None => existing.as_ref().map(|e| e.tags.clone()).unwrap_or_default(),
    };

    let author = input
        .author
        .filter(|a| !a.trim().is_empty())
        .or_else(|| existing.as_ref().map(|e| e.author.clone()))
        .unwrap_or_else(|| "human".to_string());

    let created_at = existing
        .as_ref()
        .map(|e| e.created_at.clone())
        .unwrap_or_else(|| now.clone());

    let note = MemoryNote {
        slug: slug.clone(),
        title,
        memory_type,
        tags,
        author,
        created_at,
        updated_at: now,
        links: extract_wikilinks(&content)
            .into_iter()
            .filter(|t| t != &slug)
            .collect(),
        backlinks: Vec::new(),
        word_count: content.split_whitespace().count(),
        content,
        file_path: path.to_string_lossy().to_string(),
    };

    let serialized = serialize_markdown_note(&note);
    write_text_atomic(&path, &serialized)?;

    read_memory(project_path, &slug)
}

pub fn append_memory(
    project_path: &str,
    raw_slug: &str,
    addition: &str,
    author: Option<&str>,
) -> Result<MemoryNote, String> {
    let slug = sanitize_slug(raw_slug)?;
    let dir = memory_dir(project_path)?;
    let path = dir.join(format!("{}.md", slug));

    let next_content = if path.exists() {
        let existing = read_memory(project_path, &slug)?;
        if existing.content.trim().is_empty() {
            addition.to_string()
        } else {
            format!("{}\n\n{}", existing.content.trim_end(), addition.trim_start())
        }
    } else {
        addition.to_string()
    };

    write_memory(
        project_path,
        WriteMemoryInput {
            slug,
            title: None,
            memory_type: None,
            tags: None,
            links: None,
            content: next_content,
            author: author.map(ToString::to_string),
        },
    )
}

fn ensure_links_in_content(content: &str, raw_links: &[String], self_slug: &str) -> String {
    let existing: HashSet<String> = extract_wikilinks(content).into_iter().collect();
    let mut to_add = Vec::new();
    for raw in raw_links {
        for part in raw.split(',') {
            if let Ok(target) = sanitize_slug(part) {
                if target != self_slug && !existing.contains(&target) && !to_add.contains(&target) {
                    to_add.push(target);
                }
            }
        }
    }
    if to_add.is_empty() {
        return content.to_string();
    }

    let bullets = to_add
        .iter()
        .map(|slug| format!("- [[{}]]", slug))
        .collect::<Vec<_>>()
        .join("\n");

    let trimmed = content.trim_end();
    if trimmed.contains("## Related") {
        format!("{}\n{}", trimmed, bullets)
    } else if trimmed.is_empty() {
        format!("## Related\n{}", bullets)
    } else {
        format!("{}\n\n## Related\n{}", trimmed, bullets)
    }
}

pub fn link_memory(
    project_path: &str,
    from_raw: &str,
    to_raw: &str,
    author: Option<&str>,
) -> Result<MemoryNote, String> {
    let from_slug = sanitize_slug(from_raw)?;
    let to_slug = sanitize_slug(to_raw)?;
    if from_slug == to_slug {
        return Err("Cannot link a memory note to itself.".to_string());
    }

    let note = read_memory(project_path, &from_slug)?;
    let updated_content = ensure_links_in_content(&note.content, &[to_slug], &from_slug);

    write_memory(
        project_path,
        WriteMemoryInput {
            slug: from_slug,
            title: Some(note.title),
            memory_type: Some(note.memory_type),
            tags: Some(note.tags),
            links: None,
            content: updated_content,
            author: author.map(ToString::to_string).or(Some(note.author)),
        },
    )
}

pub fn delete_memory(project_path: &str, raw_slug: &str) -> Result<Value, String> {
    let slug = sanitize_slug(raw_slug)?;
    let dir = memory_dir(project_path)?;
    let path = dir.join(format!("{}.md", slug));
    if !path.exists() {
        return Err(format!("Memory '{}' not found.", slug));
    }

    let notes = load_all_notes_from_dir(&dir);
    let affected_backlinks: Vec<String> = notes
        .iter()
        .filter(|n| n.slug != slug && n.links.iter().any(|l| l == &slug))
        .map(|n| n.slug.clone())
        .collect();

    fs::remove_file(&path).map_err(|e| format!("Failed to delete memory '{}': {}", slug, e))?;

    Ok(json!({
        "deleted": true,
        "slug": slug,
        "affectedBacklinks": affected_backlinks
    }))
}

pub fn create_handoff(
    project_path: &str,
    summary: &str,
    next_steps: Option<&str>,
    files: Vec<String>,
    links: Vec<String>,
    author: Option<&str>,
) -> Result<MemoryNote, String> {
    if summary.trim().is_empty() {
        return Err("Handoff summary is required.".to_string());
    }

    let now = Utc::now();
    let short_id = &Uuid::new_v4().simple().to_string()[..6];
    let slug = format!("handoff-{}-{}", now.format("%Y-%m-%d"), short_id);
    let title = format!("Handoff {}", now.format("%Y-%m-%d %H:%M"));

    let mut sections = vec![format!("## Summary\n{}", summary.trim())];

    if let Some(next) = next_steps.map(str::trim).filter(|s| !s.is_empty()) {
        sections.push(format!("## Next Steps\n{}", next));
    }

    let clean_files: Vec<String> = files
        .into_iter()
        .flat_map(|f| f.split(',').map(|s| s.trim().to_string()).collect::<Vec<_>>())
        .filter(|f| !f.is_empty())
        .collect();
    if !clean_files.is_empty() {
        let list = clean_files
            .iter()
            .map(|f| format!("- `{}`", f))
            .collect::<Vec<_>>()
            .join("\n");
        sections.push(format!("## Files Touched\n{}", list));
    }

    let content = sections.join("\n\n");

    write_memory(
        project_path,
        WriteMemoryInput {
            slug,
            title: Some(title),
            memory_type: Some("handoff".to_string()),
            tags: Some(vec!["handoff".to_string()]),
            links: if links.is_empty() { None } else { Some(links) },
            content,
            author: author.map(ToString::to_string),
        },
    )
}

pub fn search_memories(
    project_path: &str,
    query: &str,
    filter_type: Option<&str>,
    filter_tag: Option<&str>,
    limit: usize,
) -> Result<Vec<MemorySearchHit>, String> {
    let dir = memory_dir(project_path)?;
    let notes = load_all_notes_from_dir(&dir);
    let terms = tokenize(query);
    let raw_query_norm = normalize_text_for_search(query.trim());

    let type_filter = filter_type
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| !t.is_empty() && t != "all");
    let tag_filter = filter_tag
        .map(|t| normalize_text_for_search(t.trim().trim_start_matches('#')))
        .filter(|t| !t.is_empty());

    let mut hits: Vec<MemorySearchHit> = Vec::new();
    let max_results = limit.clamp(1, 50);

    for note in &notes {
        if let Some(ref tf) = type_filter {
            if &note.memory_type != tf {
                continue;
            }
        }
        if let Some(ref tg) = tag_filter {
            if !note.tags.iter().any(|t| t == tg) {
                continue;
            }
        }

        if raw_query_norm.is_empty() {
            let degree = (note.links.len() + note.backlinks.len()) as f64;
            hits.push(MemorySearchHit {
                slug: note.slug.clone(),
                title: note.title.clone(),
                memory_type: note.memory_type.clone(),
                tags: note.tags.clone(),
                author: note.author.clone(),
                updated_at: note.updated_at.clone(),
                score: 1.0 + degree * 0.25,
                snippet: build_excerpt(&note.content, 200),
                links: note.links.clone(),
                backlinks: note.backlinks.clone(),
            });
            continue;
        }

        let slug_norm = normalize_text_for_search(&note.slug);
        let title_norm = normalize_text_for_search(&note.title);
        let body_norm = normalize_text_for_search(&note.content);
        let mut score = 0.0f64;

        if slug_norm == raw_query_norm || title_norm == raw_query_norm {
            score += 20.0;
        } else if title_norm.contains(&raw_query_norm) || slug_norm.contains(&raw_query_norm) {
            score += 12.0;
        } else if body_norm.contains(&raw_query_norm) {
            score += 6.0;
        }

        let mut matched_terms = 0usize;
        for term in &terms {
            let mut term_hit = false;
            if slug_norm.contains(term.as_str()) {
                score += 8.0;
                term_hit = true;
            }
            if title_norm.contains(term.as_str()) {
                score += 7.0;
                term_hit = true;
            }
            if note.tags.iter().any(|t| t.contains(term.as_str())) {
                score += 6.0;
                term_hit = true;
            }
            let body_count = body_norm.matches(term.as_str()).count();
            if body_count > 0 {
                // Sublinear term frequency saturation (BM25-like damping)
                let tf = (body_count as f64) / ((body_count as f64) + 1.5);
                let length_norm = 1.0 / (1.0 + (note.word_count as f64 / 600.0));
                score += tf * 5.0 * (0.6 + 0.4 * length_norm);
                term_hit = true;
            }
            if term_hit {
                matched_terms += 1;
            }
        }

        if score <= 0.0 {
            continue;
        }

        // Reward matching a higher fraction of query terms
        if !terms.is_empty() {
            let coverage = (matched_terms as f64) / (terms.len() as f64);
            score *= 0.7 + 0.6 * coverage;
        }

        // Slight authority boost for core architectural/decision notes and well-linked hubs
        let type_boost = match note.memory_type.as_str() {
            "decision" | "architecture" => 1.15,
            "pattern" | "bug" => 1.08,
            _ => 1.0,
        };
        let graph_boost = 1.0 + ((note.links.len() + note.backlinks.len()) as f64).min(12.0) * 0.03;
        score = ((score * type_boost * graph_boost) * 100.0).round() / 100.0;

        hits.push(MemorySearchHit {
            slug: note.slug.clone(),
            title: note.title.clone(),
            memory_type: note.memory_type.clone(),
            tags: note.tags.clone(),
            author: note.author.clone(),
            updated_at: note.updated_at.clone(),
            score,
            snippet: build_search_snippet(&note.content, &terms, 220),
            links: note.links.clone(),
            backlinks: note.backlinks.clone(),
        });
    }

    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(b.updated_at.cmp(&a.updated_at))
    });
    hits.truncate(max_results);

    Ok(hits)
}

pub fn get_memory_graph(project_path: &str) -> Result<MemoryGraph, String> {
    let dir = memory_dir(project_path)?;
    let notes = load_all_notes_from_dir(&dir);

    let existing_slugs: HashSet<String> = notes.iter().map(|n| n.slug.clone()).collect();
    let mut ghost_in_degree: HashMap<String, usize> = HashMap::new();
    let mut edges: Vec<GraphEdge> = Vec::new();
    let mut by_type: HashMap<String, usize> = HashMap::new();

    for note in &notes {
        *by_type.entry(note.memory_type.clone()).or_insert(0) += 1;
        for target in &note.links {
            edges.push(GraphEdge {
                source: note.slug.clone(),
                target: target.clone(),
            });
            if !existing_slugs.contains(target) {
                *ghost_in_degree.entry(target.clone()).or_insert(0) += 1;
            }
        }
    }

    let mut nodes: Vec<GraphNode> = Vec::with_capacity(notes.len() + ghost_in_degree.len());
    let mut orphan_count = 0usize;

    for note in &notes {
        let degree = note.links.len() + note.backlinks.len();
        if degree == 0 {
            orphan_count += 1;
        }
        nodes.push(GraphNode {
            id: note.slug.clone(),
            title: note.title.clone(),
            memory_type: note.memory_type.clone(),
            tags: note.tags.clone(),
            degree,
            word_count: note.word_count,
            updated_at: note.updated_at.clone(),
            ghost: false,
        });
    }

    let mut ghost_ids: Vec<(String, usize)> = ghost_in_degree.into_iter().collect();
    ghost_ids.sort_by(|a, b| a.0.cmp(&b.0));
    let ghost_count = ghost_ids.len();

    for (ghost_slug, deg) in ghost_ids {
        nodes.push(GraphNode {
            id: ghost_slug.clone(),
            title: humanize_slug(&ghost_slug),
            memory_type: "ghost".to_string(),
            tags: Vec::new(),
            degree: deg,
            word_count: 0,
            updated_at: String::new(),
            ghost: true,
        });
    }

    let stats = GraphStats {
        total_notes: notes.len(),
        total_links: edges.len(),
        orphan_count,
        ghost_count,
        by_type,
    };

    Ok(MemoryGraph {
        nodes,
        edges,
        stats,
    })
}

pub fn open_memory_folder(project_path: &str) -> Result<Value, String> {
    let dir = memory_dir(project_path)?;
    let dir_str = dir.to_string_lossy().to_string();
    let res = crate::settings::open_project_folder(&dir_str);
    Ok(json!({
        "success": res.get("success").and_then(|v| v.as_bool()).unwrap_or(false),
        "path": dir_str
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_project_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("terminus-mem-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitize_slug_blocks_path_traversal_and_normalizes() {
        assert_eq!(sanitize_slug("../../etc/passwd").unwrap(), "etc-passwd");
        assert_eq!(sanitize_slug("Arquitetura API.md").unwrap(), "arquitetura-api");
        assert_eq!(sanitize_slug("  Auth_Flow  ").unwrap(), "auth-flow");
        assert!(sanitize_slug("...///").is_err());
    }

    #[test]
    fn wikilinks_extract_and_ignore_code_fences() {
        let md = r#"
See [[auth-flow]] and [[Database Schema|DB Schema]] plus [[auth-flow#section]].
```markdown
Not a link: [[ignored-in-code]]
```
Also [[rust-bridge]].
"#;
        let links = extract_wikilinks(md);
        assert_eq!(links, vec!["auth-flow", "database-schema", "rust-bridge"]);
    }

    #[test]
    fn crud_search_backlinks_and_graph_work_end_to_end() {
        let proj = temp_project_dir();
        let proj_str = proj.to_string_lossy().to_string();

        let n1 = write_memory(
            &proj_str,
            WriteMemoryInput {
                slug: "rust-bridge".to_string(),
                title: Some("Rust HTTP Bridge".to_string()),
                memory_type: Some("architecture".to_string()),
                tags: Some(vec!["rust".to_string(), "http".to_string()]),
                links: Some(vec!["graph-permissions".to_string()]),
                content: "Local loopback bridge on 127.0.0.1 for CLI calls.".to_string(),
                author: Some("orchestrator".to_string()),
            },
        )
        .unwrap();
        assert_eq!(n1.links, vec!["graph-permissions"]);

        let n2 = write_memory(
            &proj_str,
            WriteMemoryInput {
                slug: "graph-permissions".to_string(),
                title: Some("Graph Permissions".to_string()),
                memory_type: Some("decision".to_string()),
                tags: Some(vec!["security".to_string()]),
                links: None,
                content: "Permissions are non-transitive between canvas nodes.".to_string(),
                author: Some("human".to_string()),
            },
        )
        .unwrap();
        assert_eq!(n2.backlinks, vec!["rust-bridge"]);

        let hits = search_memories(&proj_str, "loopback bridge", None, None, 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].slug, "rust-bridge");

        let handoff = create_handoff(
            &proj_str,
            "Completed memory module",
            Some("Wire UI graph"),
            vec!["src-tauri/src/memory.rs".to_string()],
            vec!["rust-bridge".to_string()],
            Some("worker"),
        )
        .unwrap();
        assert_eq!(handoff.memory_type, "handoff");

        let graph = get_memory_graph(&proj_str).unwrap();
        assert_eq!(graph.stats.total_notes, 3);
        assert_eq!(graph.stats.total_links, 2);
        assert_eq!(graph.stats.ghost_count, 0);

        let del = delete_memory(&proj_str, "graph-permissions").unwrap();
        assert_eq!(del["deleted"], json!(true));
        assert_eq!(del["affectedBacklinks"], json!(["rust-bridge"]));

        // After deleting target, graph should show it as a ghost node
        let graph_after = get_memory_graph(&proj_str).unwrap();
        assert_eq!(graph_after.stats.ghost_count, 1);

        let _ = fs::remove_dir_all(&proj);
    }
}
