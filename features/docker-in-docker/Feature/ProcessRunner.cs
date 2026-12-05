using System.Diagnostics;
using DevcontainerConfig.Features;

namespace DevcontainerConfig.DockerInDocker.Feature;

internal static class ProcessRunner
{
    internal static async Task<(int ExitCode, string Output, string Error)> RunAsync(
        string file,
        params string[] arguments
    ) => await RunAsync(CancellationToken.None, file, arguments);

    internal static async Task<(int ExitCode, string Output, string Error)> RunAsync(
        CancellationToken cancellationToken,
        string file,
        params string[] arguments
    )
    {
        ProcessStartInfo startInfo = StartInfo(file, arguments);
        startInfo.RedirectStandardOutput = true;
        startInfo.RedirectStandardError = true;
        using Process process = Process.Start(startInfo) ?? throw new FeatureException($"cannot run {file}.");
        Task<string> output = process.StandardOutput.ReadToEndAsync();
        Task<string> error = process.StandardError.ReadToEndAsync();
        try
        {
            await process.WaitForExitAsync(cancellationToken);
        }
        catch (OperationCanceledException)
        {
            process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync();
            await Task.WhenAll(output, error);
            throw;
        }
        return (process.ExitCode, await output, await error);
    }

    internal static async Task<int> InheritAsync(string file, params string[] arguments)
    {
        using Process process =
            Process.Start(StartInfo(file, arguments)) ?? throw new FeatureException($"cannot run {file}.");
        await process.WaitForExitAsync();
        return process.ExitCode;
    }

    internal static async Task RequireSuccess(string description, string file, params string[] arguments)
    {
        (int exitCode, _, string error) = await RunAsync(file, arguments);
        if (exitCode != 0)
        {
            throw new FeatureException($"{description} exited with code {exitCode}: {error.Trim()}");
        }
    }

    private static ProcessStartInfo StartInfo(string file, IEnumerable<string> arguments)
    {
        ProcessStartInfo startInfo = new(file) { UseShellExecute = false };
        foreach (string argument in arguments)
        {
            startInfo.ArgumentList.Add(argument);
        }
        return startInfo;
    }
}
