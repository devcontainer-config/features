using System.Diagnostics;
using DevcontainerConfig.Features;

namespace DevcontainerConfig.DockerInDocker.Feature;

internal static class Entrypoint
{
    private const string DataRoot = "/var/lib/devcontainer-config/features/docker";
    private const string Docker = "/usr/local/bin/docker";
    private const string Dockerd = "/usr/local/bin/dockerd";
    private const string LogPath = "/var/log/docker-in-docker.log";
    private const string Socket = "unix:///var/run/docker.sock";
    private const string CgroupRoot = "/sys/fs/cgroup";
    private const string ExecRoot = "/var/run/docker";
    private const string PidFile = "/var/run/docker.pid";
    private const string SecurityFs = "/sys/kernel/security";

    internal static async Task RunAsync()
    {
        if (!Environment.IsPrivilegedProcess)
        {
            string executable =
                Environment.ProcessPath ?? throw new FeatureException("cannot locate the Feature binary.");
            int sudoExitCode = await ProcessRunner.InheritAsync("sudo", "-n", executable, "entrypoint");
            if (sudoExitCode != 0)
            {
                throw new FeatureException($"sudo -n {executable} entrypoint exited with code {sudoExitCode}");
            }
            return;
        }

        (int exitCode, string output, _) = await DockerInfoAsync();
        if (exitCode == 0)
        {
            string root = output.Trim();
            if (root == DataRoot)
            {
                return;
            }
            throw new FeatureException($"the daemon at /var/run/docker.sock uses data root {root}, not {DataRoot}");
        }

        RemovePidFiles();
        await AddInvokingUserAsync();
        await PreludeAsync();
        await StartAsync();
    }

    private static async Task<(int ExitCode, string Output, string Error)> DockerInfoAsync(
        CancellationToken cancellationToken = default
    ) =>
        await ProcessRunner.RunAsync(cancellationToken, Docker, "-H", Socket, "info", "--format", "{{.DockerRootDir}}");

    private static void RemovePidFiles()
    {
        File.Delete(PidFile);
        if (!Directory.Exists(ExecRoot))
        {
            return;
        }
        foreach (string pidFile in Directory.EnumerateFiles(ExecRoot, "*.pid", SearchOption.AllDirectories))
        {
            File.Delete(pidFile);
        }
    }

    private static async Task AddInvokingUserAsync()
    {
        string? user = Environment.GetEnvironmentVariable("SUDO_USER");
        if (string.IsNullOrEmpty(user))
        {
            (int exitCode, string output, string error) = await ProcessRunner.RunAsync("id", "-un");
            if (exitCode != 0)
            {
                throw new FeatureException($"id -un exited with code {exitCode}: {error.Trim()}");
            }
            user = output.Trim();
        }
        if (string.IsNullOrEmpty(user) || user == "root")
        {
            return;
        }
        await ProcessRunner.RequireSuccess($"usermod {user}", "usermod", "--append", "--groups", "docker", user);
    }

    private static async Task PreludeAsync()
    {
        if (Directory.Exists(SecurityFs) && !await IsMountPointAsync(SecurityFs))
        {
            (int exitCode, _, string error) = await ProcessRunner.RunAsync(
                "mount",
                "-t",
                "securityfs",
                "securityfs",
                SecurityFs
            );
            if (exitCode != 0)
            {
                Console.Error.WriteLine($"securityfs: mount exited with code {exitCode}: {error.Trim()}");
            }
        }

        await ProcessRunner.RequireSuccess("mount --make-rshared /", "mount", "--make-rshared", "/");
        await MovePidsAsync();
    }

    // cgroup v2: move the root group's processes into a child group before delegating the controllers.
    // A docker exec runtime helper (runc:[2:INIT]) joins this cgroup while it runs in the host PID
    // namespace, so cgroup.procs reports it as pid 0; it cannot be moved from here and leaves when it
    // execs its command, so retry briefly. The kernel rejects the cgroup.subtree_control write while the
    // root group still has processes.
    private static async Task MovePidsAsync()
    {
        string controllers = Path.Join(CgroupRoot, "cgroup.controllers");
        if (!File.Exists(controllers))
        {
            return;
        }
        string init = Path.Join(CgroupRoot, "init");
        Directory.CreateDirectory(init);
        string rootProcs = Path.Join(CgroupRoot, "cgroup.procs");
        string initProcs = Path.Join(init, "cgroup.procs");
        string[] names = (await File.ReadAllTextAsync(controllers)).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (names.Length == 0)
        {
            return;
        }
        string subtreeControl = Path.Join(CgroupRoot, "cgroup.subtree_control");
        string enable = string.Join(" ", names.Select(name => "+" + name));
        using CancellationTokenSource timeout = new();
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        while (true)
        {
            foreach (string pid in await File.ReadAllLinesAsync(rootProcs))
            {
                if (pid.Length == 0 || pid == "0")
                {
                    continue;
                }
                try
                {
                    await File.AppendAllTextAsync(initProcs, pid + "\n");
                }
                catch (IOException) when (!Directory.Exists($"/proc/{pid}"))
                {
                    // The process exited between reading the list and moving it.
                }
            }
            try
            {
                await File.WriteAllTextAsync(subtreeControl, enable);
                return;
            }
            catch (IOException exception)
            {
                try
                {
                    await Task.Delay(TimeSpan.FromMilliseconds(100), timeout.Token);
                }
                catch (OperationCanceledException)
                {
                    string[] remaining = [.. (await File.ReadAllLinesAsync(rootProcs)).Where(pid => pid.Length > 0)];
                    throw new FeatureException(
                        $"cannot enable the cgroup controllers ({enable}): {exception.Message}; "
                            + $"processes in {rootProcs}: {string.Join(",", remaining)}"
                    );
                }
            }
        }
    }

    private static async Task StartAsync()
    {
        await File.WriteAllTextAsync(LogPath, "");
        ProcessStartInfo startInfo = new("/bin/sh") { UseShellExecute = false };
        startInfo.ArgumentList.Add("-c");
        startInfo.ArgumentList.Add("exec \"$1\" --data-root \"$2\" >>\"$3\" 2>&1");
        startInfo.ArgumentList.Add("sh");
        startInfo.ArgumentList.Add(Dockerd);
        startInfo.ArgumentList.Add(DataRoot);
        startInfo.ArgumentList.Add(LogPath);
        startInfo.Environment["container"] = "docker";
        using Process daemon = Process.Start(startInfo) ?? throw new FeatureException("cannot start dockerd.");

        using CancellationTokenSource timeout = new();
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        try
        {
            while (true)
            {
                (int exitCode, string output, _) = await DockerInfoAsync(timeout.Token);
                if (exitCode == 0)
                {
                    string root = output.Trim();
                    if (root == DataRoot)
                    {
                        return;
                    }
                    throw new FeatureException(
                        $"the daemon at /var/run/docker.sock uses data root {root}, not {DataRoot}"
                    );
                }
                if (daemon.HasExited)
                {
                    break;
                }
                await Task.Delay(TimeSpan.FromSeconds(1), timeout.Token);
            }
        }
        catch (OperationCanceledException)
        {
            // The deadline also bounds a docker info call that does not return.
        }

        string log = File.Exists(LogPath) ? await File.ReadAllTextAsync(LogPath) : "";
        Console.Error.Write(log);
        if (!log.EndsWith('\n'))
        {
            Console.Error.WriteLine();
        }
        throw new FeatureException(
            daemon.HasExited
                ? $"dockerd exited with code {daemon.ExitCode}; the log is at {LogPath}"
                : $"dockerd did not answer within 30 seconds; the log is at {LogPath}"
        );
    }

    private static async Task<bool> IsMountPointAsync(string path)
    {
        (int exitCode, _, string error) = await ProcessRunner.RunAsync("mountpoint", "-q", path);
        return exitCode switch
        {
            0 => true,
            32 => false,
            _ => throw new FeatureException($"mountpoint -q {path} exited with code {exitCode}: {error.Trim()}"),
        };
    }
}
