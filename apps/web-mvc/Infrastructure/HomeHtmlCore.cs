using System;

namespace NYCExplorer;

internal static class HomeHtmlCore
{
  /// <summary>
  /// Injects overlay script tags just before &lt;/body&gt; when enabled; otherwise returns html unchanged.
  /// </summary>
  public static string WithOverlayScripts(string html, bool overlayEnabled)
  {
    if (!overlayEnabled || string.IsNullOrEmpty(html)) return html ?? string.Empty;
    const string needle = "</body>";
    if (html.IndexOf(needle, StringComparison.OrdinalIgnoreCase) < 0) return html;
    const string scripts =
      "<script src=\"/js/_overlay/overlay-core.js\"></script>" +
      "<script src=\"/js/_overlay/overlay-announce.js\"></script>";
    // Replace first occurrence (case-sensitive match is fine because our template uses lowercase)
    return html.Replace(needle, scripts + needle);
  }

  /// <summary>
  /// Injects window.ENV script into &lt;head&gt; with app configuration.
  /// </summary>
  public static string InjectEnvScript(string html, string appConfigJson)
  {
    var script = $"<script id=\"app-env\">window.ENV = {appConfigJson};</script>";
    var idx = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
    if (idx >= 0)
    {
      return html.Insert(idx, script);
    }

    return script + html;
  }

  // Program.cs (which holds the page template) is frozen, so page-head changes are swaps made here. Each "from" must be in
  // the template exactly once; home-head.spec.ts checks the page that comes out.
  private static readonly (string From, string To)[] TemplateSwaps =
  {
    ("<html>", "<!DOCTYPE html>\n<html lang=\"en\">"),
    ("<meta charset=\"utf-8\">", "<meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"),
    ("<title>NYC Explorer</title>", "<title>New York City Explorer</title>"
      + "<meta name=\"description\" content=\"Old New York on today's streets: pick a start and an end in Manhattan and see what happened along your route.\">"
      + "<meta property=\"og:title\" content=\"New York City Explorer\">"
      + "<meta property=\"og:description\" content=\"Old New York on today's streets: pick a start and an end in Manhattan and see what happened along your route.\">"
      + "<meta property=\"og:type\" content=\"website\">"),
    ("<h1>NYC Explorer</h1>", "<h1>New York City Explorer</h1>"),
    // Leaflet comes from this app, not from an outside host. The app's own styles load after it.
    ("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css\" />", "/vendor/leaflet/leaflet.css\" />\n  <link rel=\"stylesheet\" href=\"/css/site.css\" />"),
    ("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "/vendor/leaflet/leaflet.js"),
    ("<ol id=\"route-steps\"></ol>", "<ol id=\"route-steps\"></ol>\n<p class=\"site-note\"><a href=\"/credits.html\">Credits and sources</a></p>"),
  };

  public static string SwapTemplateParts(string html)
  {
    foreach (var (from, to) in TemplateSwaps)
    {
      var at = html.IndexOf(from, StringComparison.Ordinal);
      if (at < 0 || html.IndexOf(from, at + from.Length, StringComparison.Ordinal) >= 0)
      {
        throw new InvalidOperationException($"Page template: expected exactly one \"{from}\"");
      }

      html = html.Remove(at, from.Length).Insert(at, to);
    }

    return html;
  }

  /// <summary>
  /// Replaces placeholders in the inline template, then injects overlay scripts and ENV.
  /// </summary>
  public static string ProcessTemplate(string template, string configJson, string messagesJson, bool overlayEnabled)
  {
    var html = SwapTemplateParts(template ?? string.Empty)
      .Replace("__APP_CONFIG__", configJson ?? "{}")
      .Replace("__ERROR_MESSAGES__", messagesJson ?? "{}");
    html = WithOverlayScripts(html, overlayEnabled);
    html = InjectEnvScript(html, configJson ?? "{}");
    return html;
  }
}
