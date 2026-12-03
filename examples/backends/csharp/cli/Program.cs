var a = args.Concat(new string?[] { null, null, null }).ToArray();
Console.WriteLine(SelfRtcToken.Create(
    Environment.GetEnvironmentVariable("SELFRTC_API_KEY")!,
    Environment.GetEnvironmentVariable("SELFRTC_API_SECRET")!,
    a[0] ?? "alice", a[1], a[2]));
