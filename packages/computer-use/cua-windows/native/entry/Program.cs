// The executable is a private helper launched by the dsh Windows provider.
using System.CommandLine;
using DeepSeek.Cua.Protocol;
using DeepSeek.Cua.Windows;

using var exceptionLog = args.Contains("--shared-server", StringComparer.Ordinal) ? new NativeExceptionLog() : null;

try
{
    if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 19041))
    {
        throw new NativeFailure("UNSUPPORTED", "Windows CUA requires Windows 10 build 19041 or later");
    }

    var serve = new Option<bool>("--serve") { Arity = ArgumentArity.Zero };
    var sharedServer = new Option<bool>("--shared-server") { Arity = ArgumentArity.Zero };
    var bridge = new Option<bool>("--bridge") { Arity = ArgumentArity.Zero };
    // Quitting the Desktop application stops the service it leaves behind, so no helper keeps the
    // application directory open for the installer that replaces it by renaming the tree.
    var stopSharedServer = new Option<bool>("--stop-shared-server") { Arity = ArgumentArity.Zero };
    var instanceId = new Option<Guid>("--instance-id");
    // A Windows Host names its own process; a WSL Host omits this, leaving zero.
    var hostPid = new Option<int>("--host-pid");
    // Not `Required`: the stop mode above identifies the service through this process's own bytes.
    var runtimeKey = new Option<string>("--runtime-key");
    var connectTimeoutMs = new Option<int>("--connect-timeout-ms") { Required = true };
    var graceMs = new Option<int>("--grace-ms") ;

    var rootCommand = new RootCommand
    {
        Options =
        {
            serve,
            sharedServer,
            bridge,
            stopSharedServer,
            instanceId,
            hostPid,
            runtimeKey,
            connectTimeoutMs,
            graceMs,
        }
    };

    var parseResult = rootCommand.Parse(args);
    if (parseResult.Errors.Count != 0)
        throw new NativeFailure("INVALID_ARGUMENT", "The helper must be launched by the dsh Windows provider");

    var runtime = Applications.Digest(Environment.ProcessPath!);
    var requested = parseResult.GetValue(runtimeKey);
    // The stop mode identifies the service through this process's own bytes, so it needs no key.
    if (requested is not null && runtime != requested) throw new NativeFailure("NATIVE_STARTUP", "The helper executable changed before startup");
    if (parseResult.GetValue(stopSharedServer))
    {
        SharedRuntime.StopSharedServer(runtime, parseResult.GetRequiredValue(connectTimeoutMs));
        return 0;
    }
    if (requested is null) throw new NativeFailure("INVALID_ARGUMENT", "A runtime key is required to serve Computer Use");

    if (parseResult.GetValue(sharedServer))
        SharedRuntime.Serve(runtime, parseResult.GetRequiredValue(connectTimeoutMs), parseResult.GetRequiredValue(graceMs));
    else if (parseResult.GetValue(bridge))
        await SharedRuntime.Bridge(runtime, parseResult.GetRequiredValue(connectTimeoutMs));
    else if (parseResult.GetValue(serve))
        await SharedRuntime.Connect(parseResult.GetRequiredValue(instanceId).ToString("N"), runtime, parseResult.GetRequiredValue(connectTimeoutMs), parseResult.GetRequiredValue(graceMs), parseResult.GetValue(hostPid));
    else
        throw new NativeFailure("INVALID_ARGUMENT", "The helper must be launched by the dsh Windows provider");

    return 0;
}
catch (Exception error)
{
    Console.Error.WriteLine(error is NativeFailure failure ? $"{failure.Code}: {failure.Message}" : $"NATIVE_STARTUP: {error.Message}");
    return -1;
}
