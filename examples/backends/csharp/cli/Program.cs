var a = args.Concat(new string?[] { null, null, null }).ToArray();
Console.WriteLine(OpenRtcToken.Create(
    Environment.GetEnvironmentVariable("OPENRTC_API_KEY")!,
    Environment.GetEnvironmentVariable("OPENRTC_API_SECRET")!,
    a[0] ?? "alice", a[1], a[2]));
