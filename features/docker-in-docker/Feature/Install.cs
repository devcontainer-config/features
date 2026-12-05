using DevcontainerConfig.Features;

namespace DevcontainerConfig.DockerInDocker.Feature;

internal static class Install
{
    private const string BinDir = "/usr/local/bin";
    private const string LibexecDir = "/usr/local/libexec/docker";
    private const string PluginDir = "/usr/local/libexec/docker/cli-plugins";

    internal static async Task RunAsync(string stagedDir)
    {
        string engine = RequireKey(Path.Join(stagedDir, "engine"), "engine");
        string? buildx = OptionalKey(Path.Join(stagedDir, "buildx"), "buildx");
        string? compose = OptionalKey(Path.Join(stagedDir, "compose"), "compose");

        LinkAll(engine, BinDir);
        LinkAll(engine, LibexecDir);
        if (buildx is not null)
        {
            LinkAll(buildx, PluginDir);
        }
        if (compose is not null)
        {
            LinkAll(compose, PluginDir);
        }

        await ProcessRunner.RequireSuccess("groupadd", "groupadd", "--system", "--force", "docker");
        string? remoteUser = Environment.GetEnvironmentVariable("_REMOTE_USER");
        if (!string.IsNullOrEmpty(remoteUser) && remoteUser != "root")
        {
            (int exitCode, _, string error) = await ProcessRunner.RunAsync("getent", "passwd", remoteUser);
            switch (exitCode)
            {
                case 0:
                    await ProcessRunner.RequireSuccess(
                        $"usermod {remoteUser}",
                        "usermod",
                        "--append",
                        "--groups",
                        "docker",
                        remoteUser
                    );
                    break;
                case 2:
                    break;
                default:
                    throw new FeatureException(
                        $"getent passwd {remoteUser} exited with code {exitCode}: {error.Trim()}"
                    );
            }
        }
    }

    private static void LinkAll(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (string file in Directory.EnumerateFiles(source))
        {
            SymbolicLink.Replace(Path.Join(destination, Path.GetFileName(file)), file);
        }
    }

    private static string RequireKey(string directory, string component)
    {
        string[] keys = Directory.Exists(directory) ? Directory.GetDirectories(directory) : [];
        if (keys.Length != 1)
        {
            throw new FeatureException(
                $"expected exactly one {component} version under {directory}, found {keys.Length}"
            );
        }
        return keys[0];
    }

    private static string? OptionalKey(string directory, string component)
    {
        string[] keys = Directory.Exists(directory) ? Directory.GetDirectories(directory) : [];
        if (keys.Length > 1)
        {
            throw new FeatureException(
                $"expected at most one {component} version under {directory}, found {keys.Length}"
            );
        }
        return keys.Length == 0 ? null : keys[0];
    }
}
