using System;
using System.IO;
using Microsoft.AspNetCore.Hosting;

namespace NYCExplorer;

public static class ContentPathHelper
{
    public static string GetPoiFilePath(IWebHostEnvironment env, string poiId)
    {
        if (env is null)
        {
            throw new ArgumentNullException(nameof(env));
        }

        return Path.Combine(env.ContentRootPath, "..", "..", "content", "poi.v1.json");
    }

    public static string GetStoriesFilePath(IWebHostEnvironment env)
    {
        if (env is null)
        {
            throw new ArgumentNullException(nameof(env));
        }

        return Path.Combine(env.ContentRootPath, "..", "..", "content", "stories.v1.json");
    }

    public static string GetWalkGraphFilePath(IWebHostEnvironment env)
    {
        if (env is null)
        {
            throw new ArgumentNullException(nameof(env));
        }

        return Path.Combine(env.ContentRootPath, "..", "..", "content", "walk-graph.v1.json");
    }

    public static string GetContentFilePath(IWebHostEnvironment env, string fileName)
    {
        if (env is null)
        {
            throw new ArgumentNullException(nameof(env));
        }

        return Path.Combine(env.ContentRootPath, "..", "..", "content", fileName);
    }
}
